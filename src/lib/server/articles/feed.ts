/**
 * Minimal, dependency-free RSS 2.0 / Atom parsing and HTML → text helpers.
 * Tolerant by design: feeds are messy, and one bad item must not sink the rest.
 */

import { decodeEntities, htmlToText } from "$lib/server/html";

export { decodeEntities, htmlToText };

export type FeedItem = {
	title: string;
	url: string;
	publishedAt: Date | null;
	/** Plain-text summary */
	description: string;
	/** Plain-text full content when the feed includes it (Atom content / content:encoded) */
	content: string | null;
	imageUrl: string | null;
	categories: string[];
};

function unwrapCdata(s: string): { text: string; wasCdata: boolean } {
	const m = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
	return m ? { text: m[1]!, wasCdata: true } : { text: s, wasCdata: false };
}

/** Raw tag content → HTML string (CDATA unwrapped, escaped HTML unescaped). */
function tagHtml(raw: string): string {
	const { text, wasCdata } = unwrapCdata(raw);
	// Atom type="html" and many RSS feeds escape the markup instead of using CDATA
	return wasCdata ? text : decodeEntities(text);
}

function escapeTag(name: string) {
	return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getTag(block: string, names: string[]): string | null {
	for (const name of names) {
		const re = new RegExp(`<${escapeTag(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeTag(name)}>`, "i");
		const m = block.match(re);
		if (m?.[1] !== undefined && m[1].trim()) return m[1];
	}
	return null;
}

function getAttr(tag: string, attr: string): string | null {
	const m = tag.match(new RegExp(`\\s${attr}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"));
	return m ? decodeEntities(m[2] ?? m[3] ?? "") : null;
}

function getLink(block: string): string | null {
	// RSS: <link>url</link>
	const rss = getTag(block, ["link"]);
	if (rss && /^\s*https?:/i.test(unwrapCdata(rss).text)) return decodeEntities(unwrapCdata(rss).text.trim());
	// Atom: <link rel="alternate" href="…"/> (or a <link> without rel)
	const links = block.match(/<link\b[^>]*>/gi) ?? [];
	const pick =
		links.find((l) => /rel\s*=\s*["']alternate["']/i.test(l)) ?? links.find((l) => !/\srel\s*=/i.test(l));
	const href = pick ? getAttr(pick, "href") : null;
	if (href) return href.trim();
	const guid = getTag(block, ["guid", "id"]);
	const g = guid ? unwrapCdata(guid).text.trim() : "";
	return /^https?:/i.test(g) ? decodeEntities(g) : null;
}

function getImage(block: string, html: string): string | null {
	for (const tagName of ["media:thumbnail", "media:content", "enclosure"]) {
		const m = block.match(new RegExp(`<${escapeTag(tagName)}\\b[^>]*>`, "i"));
		if (!m) continue;
		const type = getAttr(m[0], "type");
		if (tagName === "enclosure" && type && !type.startsWith("image/")) continue;
		const url = getAttr(m[0], "url");
		if (url) return url;
	}
	const img = html.match(/<img\b[^>]*>/i);
	const src = img ? getAttr(img[0], "src") : null;
	return src && /^https?:/i.test(src) ? src : null;
}

/** Drop feed boilerplate like "The post … first appeared on …" and "Watch on Aeon". */
function cleanSummary(text: string): string {
	return text
		.split("\n")
		.map((l) => l.trim())
		.filter(
			(l) =>
				l &&
				!/^the post .* (first )?appeared (first )?on /i.test(l) &&
				!/^(watch|read|listen) on \w+/i.test(l) &&
				!/^- (by|directed by) /i.test(l) &&
				!/^continue reading/i.test(l),
		)
		.join(" ")
		.replace(/\s+/g, " ")
		.trim();
}

export function parseFeed(xml: string): FeedItem[] {
	const blocks = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) ?? [];
	const items: FeedItem[] = [];
	for (const block of blocks) {
		try {
			const titleRaw = getTag(block, ["title"]);
			const url = getLink(block);
			if (!titleRaw || !url) continue;
			const title = htmlToText(tagHtml(titleRaw));
			const summaryHtml = tagHtml(getTag(block, ["description", "summary"]) ?? "");
			const contentHtml = tagHtml(getTag(block, ["content:encoded", "content"]) ?? "");
			const dateRaw = getTag(block, ["pubDate", "published", "updated", "dc:date"]);
			const date = dateRaw ? new Date(unwrapCdata(dateRaw).text.trim()) : null;
			const content = contentHtml ? htmlToText(contentHtml) : null;
			let description = cleanSummary(htmlToText(summaryHtml));
			if (!description && content) description = content.slice(0, 400);
			const categories = [
				...[...block.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/gi)].map((m) =>
					htmlToText(tagHtml(m[1] ?? "")),
				),
				...[...block.matchAll(/<category\b[^>]*\bterm\s*=\s*["']([^"']+)["'][^>]*\/?>/gi)].map((m) =>
					decodeEntities(m[1] ?? ""),
				),
			].filter(Boolean);
			items.push({
				title,
				url,
				publishedAt: date && !Number.isNaN(date.getTime()) ? date : null,
				description,
				content: content && content.length > description.length ? content : null,
				imageUrl: getImage(block, summaryHtml || contentHtml),
				categories,
			});
		} catch {
			/* skip malformed item */
		}
	}
	return items;
}

/** Strip tracking parameters and fragments so the same article always has one URL. */
export function canonicalUrl(url: string): string {
	try {
		const u = new URL(url);
		u.hash = "";
		for (const k of [...u.searchParams.keys()]) {
			if (/^(utm_|at_|ref$|src$|cmp$|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k);
		}
		return u.toString();
	} catch {
		return url;
	}
}

/**
 * Extract the readable body of an article page: paragraphs inside <article>
 * (or <main>, or the whole page), skipping navigation and short UI snippets.
 */
export function extractArticleText(html: string): string {
	const body = html
		.replace(/<(script|style|noscript|svg|iframe|nav|header|footer|aside|form|figure)\b[\s\S]*?<\/\1>/gi, " ");
	const scope =
		body.match(/<article\b[\s\S]*<\/article>/i)?.[0] ?? body.match(/<main\b[\s\S]*<\/main>/i)?.[0] ?? body;
	const paragraphs = [...scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
		.map((m) => htmlToText(m[1] ?? "").replace(/\s+/g, " ").trim())
		.filter((p) => p.length >= 60 && !/^(sign up|subscribe|advertisement|read more|related:)/i.test(p));
	return paragraphs.join("\n");
}
