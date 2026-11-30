/**
 * Daily Article — one global article per UTC day.
 *
 * 1. Fetch the configured publication feeds in parallel (failures tolerated).
 * 2. Drop articles already used on earlier days, videos/podcasts and stale items.
 * 3. Rank by source quality, vocabulary richness, freshness and topic rotation
 *    (deterministic per day, so every server instance picks the same article).
 * 4. Get the body text (feed content, else the publisher page) and extract
 *    vocabulary with the paragraph analyzer's engine.
 * 5. Persist, so the article and its words stay fixed for the day.
 *
 * Fallback: Wikipedia's "Today's featured article" when no feed is usable.
 * Per user, words already in their collection are filtered out at read time.
 */
import { prisma } from "$lib/prisma";
import { extractVocabulary } from "$lib/server/analyzer";
import { fetchWordFrequency } from "$lib/server/relations";
import { isCommon } from "$lib/server/analyzer/text";
import {
	fetchWithTimeout,
	hashString,
	isUniqueViolation,
	seededRandom,
	utcDayKey,
} from "$lib/server/daily";
import type { AnalyzedWord, ArticleTopic, DailyArticleView } from "$lib/types";
import type { Prisma } from "../../../../generated/prisma/client";
import { canonicalUrl, extractArticleText, parseFeed, type FeedItem } from "./feed";
import { TOPIC_LABELS } from "$lib/articleTopics";
import { ARTICLE_SOURCES, classifyTopic, type ArticleSource } from "./sources";

export class ArticleUnavailableError extends Error {}

const USER_AGENT = "VocabVault/1.0 (daily reading feature)";
const FEED_TIMEOUT_MS = 8000;
const PAGE_TIMEOUT_MS = 8000;
const MAX_PAGE_CHARS = 2_000_000;
const MAX_AGE_DAYS = 14;
const DAY_MS = 86_400_000;
/** Below this, the feed's content is a teaser and we try the publisher page */
const MIN_BODY_CHARS = 1200;
const MAX_ANALYZE_CHARS = 6000;
const MAX_STORED_WORDS = 20;
/**
 * Words more frequent than this (per million) are everyday vocabulary for an
 * intermediate reader ("exposure" ≈ 33, "satellite" ≈ 10) and are dropped;
 * "convergence" ≈ 7, "ubiquitous" ≈ 2.7, "corroborate" ≈ 0.7 are kept.
 */
export const MAX_WORD_FREQUENCY = 8;
export const MAX_SHOWN_WORDS = 12;
const FAILURE_COOLDOWN_MS = 2 * 60 * 1000;
const EXTRACTION_RETRY_MS = 15 * 60 * 1000;
const SKIP_URL = /\/(videos?|audio|podcasts?|live|av|sounds|galler(y|ies)|pictures?|newsletters?|quiz(zes)?)\//i;

export type ArticleCandidate = FeedItem & {
	source: ArticleSource;
	topic: ArticleTopic;
	score: number;
};

type ArticleRow = {
	id: string;
	date: string;
	url: string;
	title: string;
	source: string;
	sourceId: string;
	topic: string;
	description: string;
	publishedAt: Date | null;
	imageUrl: string | null;
	readingMinutes: number | null;
	bodyText: string;
	words: unknown;
	engine: string;
	extractedAt: Date | null;
	createdAt: Date;
};

/** Share of words likely to stretch an intermediate reader (long and not everyday). */
export function vocabularyRichness(text: string): number {
	const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
	if (words.length < 15) return 0;
	return words.filter((w) => w.length >= 7 && !isCommon(w)).length / words.length;
}

export function scoreCandidates(
	items: { item: FeedItem; source: ArticleSource }[],
	{
		usedUrls,
		recentTopics,
		now,
		seed,
	}: { usedUrls: Set<string>; recentTopics: string[]; now: Date; seed: string },
): ArticleCandidate[] {
	const rand = seededRandom(hashString(seed));
	const byUrl = new Map<string, ArticleCandidate>();
	for (const { item, source } of items) {
		const url = canonicalUrl(item.url);
		if (byUrl.has(url) || usedUrls.has(url) || SKIP_URL.test(new URL(url, "https://x").pathname)) continue;
		if (!item.title || item.description.length < 40) continue;
		const ageDays = item.publishedAt ? (now.getTime() - item.publishedAt.getTime()) / DAY_MS : 7;
		if (ageDays > MAX_AGE_DAYS || ageDays < -1) continue;

		const topic = classifyTopic(source.topic, item.categories, item.title);
		const sample = `${item.title} ${item.description} ${(item.content ?? "").slice(0, 4000)}`;
		const score =
			source.weight * 2 +
			vocabularyRichness(sample) * 10 +
			((item.content?.length ?? 0) >= MIN_BODY_CHARS ? 0.75 : 0) -
			Math.max(0, ageDays) * 0.08 +
			(recentTopics.includes(topic) ? -1.5 : 0.5) + // rotate topics day to day
			rand() * 0.6; // deterministic tie-breaker for the day
		byUrl.set(url, { ...item, url, source, topic, score });
	}
	return [...byUrl.values()].sort((a, b) => b.score - a.score);
}

async function fetchFeedItems(fetchFn: typeof fetch): Promise<{ item: FeedItem; source: ArticleSource }[]> {
	const results = await Promise.allSettled(
		ARTICLE_SOURCES.map(async (source) => {
			const res = await fetchWithTimeout(fetchFn, source.feedUrl, FEED_TIMEOUT_MS, {
				headers: {
					"User-Agent": USER_AGENT,
					Accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8",
				},
				redirect: "follow",
			});
			if (!res.ok) throw new Error(`${source.id}: HTTP ${res.status}`);
			return parseFeed(await res.text()).map((item) => ({ item, source }));
		}),
	);
	const failed = results.filter((r) => r.status === "rejected").length;
	if (failed) console.warn(`[article] ${failed}/${ARTICLE_SOURCES.length} feeds failed`);
	return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

async function fetchPageText(url: string, fetchFn: typeof fetch): Promise<string> {
	try {
		const res = await fetchWithTimeout(fetchFn, url, PAGE_TIMEOUT_MS, {
			headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
			redirect: "follow",
		});
		if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return "";
		return extractArticleText((await res.text()).slice(0, MAX_PAGE_CHARS));
	} catch {
		return "";
	}
}

/** Best available body text: full feed content, else the publisher page, else the summary. */
async function resolveBody(c: FeedItem, fetchFn: typeof fetch): Promise<string> {
	if (c.content && c.content.length >= MIN_BODY_CHARS) return c.content;
	const page = await fetchPageText(c.url, fetchFn);
	if (page.length > (c.content?.length ?? 0) && page.length > c.description.length) return page;
	return c.content ?? c.description;
}

/** Cut long text at a sentence boundary (analysis cost grows with length). */
export function trimToSentence(text: string, max: number): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, max);
	const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
	return end > max * 0.5 ? cut.slice(0, end + 1) : cut;
}

const WIKIPEDIA_SOURCE: ArticleSource = {
	id: "wikipedia",
	name: "Wikipedia",
	feedUrl: "https://api.wikimedia.org/feed/v1/wikipedia/en/featured",
	topic: "general",
	weight: 0.7,
};

/** Wikipedia's "Today's featured article" — the fallback when no feed is usable. */
async function wikipediaFeatured(date: string, fetchFn: typeof fetch): Promise<ArticleCandidate | null> {
	try {
		const res = await fetchWithTimeout(fetchFn, `${WIKIPEDIA_SOURCE.feedUrl}/${date.replaceAll("-", "/")}`, FEED_TIMEOUT_MS, {
			headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
		});
		if (!res.ok) return null;
		const data = (await res.json()) as {
			tfa?: {
				titles?: { normalized?: string };
				extract?: string;
				content_urls?: { desktop?: { page?: string } };
				thumbnail?: { source?: string };
			};
		};
		const tfa = data.tfa;
		const page = tfa?.content_urls?.desktop?.page;
		const title = tfa?.titles?.normalized;
		if (!tfa || !page || !title || !tfa.extract) return null;
		const extract = tfa.extract.trim();
		return {
			title,
			url: canonicalUrl(page),
			publishedAt: new Date(`${date}T00:00:00Z`),
			description: trimToSentence(extract, 320),
			content: extract,
			imageUrl: tfa.thumbnail?.source ?? null,
			categories: [],
			source: WIKIPEDIA_SOURCE,
			topic: "general",
			score: 0,
		};
	} catch {
		return null;
	}
}

async function extractWords(
	body: string,
	fetchFn: typeof fetch,
): Promise<{ words: AnalyzedWord[]; engine: "ai" | "dictionary" | "none" }> {
	try {
		const r = await extractVocabulary(trimToSentence(body, MAX_ANALYZE_CHARS), {
			maxWords: MAX_STORED_WORDS,
			fetchFn,
		});
		// The AI engine already judges difficulty; the dictionary engine needs a rarity check
		const words = r.engine === "dictionary" ? await dropEverydayWords(r.words, fetchFn) : r.words;
		// No words at all almost always means the dictionary was unreachable — retry later
		return words.length ? { words, engine: r.engine } : { words: [], engine: "none" };
	} catch (err) {
		console.error("[article] vocabulary extraction failed:", (err as Error).message);
		return { words: [], engine: "none" };
	}
}

/** Remove words too common to be worth learning. Unknown frequency → keep the word. */
export async function dropEverydayWords(words: AnalyzedWord[], fetchFn: typeof fetch): Promise<AnalyzedWord[]> {
	const freqs = await Promise.all(words.map((w) => fetchWordFrequency(w.word, fetchFn)));
	return words.filter((_, i) => freqs[i] === null || freqs[i]! <= MAX_WORD_FREQUENCY);
}

function readingMinutes(body: string): number | null {
	if (body.length < MIN_BODY_CHARS) return null;
	return Math.max(1, Math.round((body.match(/\S+/g)?.length ?? 0) / 230));
}

async function createArticle(date: string, now: Date, fetchFn: typeof fetch): Promise<ArticleRow> {
	const previous = await prisma.dailyArticle.findMany({
		select: { url: true, topic: true },
		orderBy: { date: "desc" },
		take: 1000,
	});
	const usedUrls = new Set(previous.map((p) => p.url));
	const recentTopics = previous.slice(0, 2).map((p) => p.topic);

	const ranked = scoreCandidates(await fetchFeedItems(fetchFn), { usedUrls, recentTopics, now, seed: date });

	let chosen: { c: ArticleCandidate; body: string } | null = null;
	for (const c of ranked.slice(0, 3)) {
		const body = await resolveBody(c, fetchFn);
		if (!chosen || body.length > chosen.body.length) chosen = { c, body };
		if (body.length >= MIN_BODY_CHARS) break;
	}
	if (!chosen) {
		const wiki = await wikipediaFeatured(date, fetchFn);
		if (wiki && !usedUrls.has(wiki.url)) chosen = { c: wiki, body: await resolveBody(wiki, fetchFn) };
	}
	if (!chosen) {
		throw new ArticleUnavailableError("Couldn't reach any of our article sources. Please try again shortly.");
	}

	const { c, body } = chosen;
	const vocab = await extractWords(body, fetchFn);
	try {
		return await prisma.dailyArticle.create({
			data: {
				date,
				url: c.url,
				title: c.title.slice(0, 300),
				source: c.source.name,
				sourceId: c.source.id,
				topic: c.topic,
				description: trimToSentence(c.description, 500),
				publishedAt: c.publishedAt,
				imageUrl: c.imageUrl,
				readingMinutes: readingMinutes(body),
				bodyText: trimToSentence(body, 20_000),
				words: vocab.words as unknown as Prisma.InputJsonValue,
				engine: vocab.engine,
				extractedAt: new Date(),
			},
		});
	} catch (err) {
		if (isUniqueViolation(err)) {
			const existing = await prisma.dailyArticle.findUnique({ where: { date } });
			if (existing) return existing;
		}
		throw err;
	}
}

/** Vocabulary extraction failed when the article was picked — try again (same article). */
async function retryExtraction(row: ArticleRow, now: Date, fetchFn: typeof fetch): Promise<ArticleRow> {
	const last = (row.extractedAt ?? row.createdAt).getTime();
	if (now.getTime() - last < EXTRACTION_RETRY_MS) return row;
	const vocab = await extractWords(row.bodyText, fetchFn);
	return prisma.dailyArticle.update({
		where: { id: row.id },
		data: {
			words: vocab.words as unknown as Prisma.InputJsonValue,
			engine: vocab.engine,
			extractedAt: new Date(),
		},
	});
}

const inflight = new Map<string, Promise<ArticleRow>>();
let lastFailure: { date: string; at: number; message: string } | null = null;

function once(key: string, fn: () => Promise<ArticleRow>): Promise<ArticleRow> {
	let p = inflight.get(key);
	if (!p) {
		p = fn().finally(() => inflight.delete(key));
		inflight.set(key, p);
	}
	return p;
}

/** Today's article row, picking and persisting it on the first request of the day. */
export async function ensureDailyArticle(
	{ now = new Date(), fetchFn = fetch }: { now?: Date; fetchFn?: typeof fetch } = {},
): Promise<ArticleRow> {
	const date = utcDayKey(now);
	const row = await prisma.dailyArticle.findUnique({ where: { date } });
	if (row) {
		return row.engine === "none" ? once(`extract:${date}`, () => retryExtraction(row, now, fetchFn)) : row;
	}
	// Don't hammer every source on each page view while they're down
	if (lastFailure?.date === date && Date.now() - lastFailure.at < FAILURE_COOLDOWN_MS) {
		throw new ArticleUnavailableError(lastFailure.message);
	}
	try {
		const created = await once(`create:${date}`, () => createArticle(date, now, fetchFn));
		lastFailure = null;
		return created;
	} catch (err) {
		const message =
			err instanceof ArticleUnavailableError ? err.message : "Couldn't load today's article. Please try again shortly.";
		lastFailure = { date, at: Date.now(), message };
		if (err instanceof ArticleUnavailableError) throw err;
		console.error("[article] failed to create today's article:", err);
		throw new ArticleUnavailableError(message);
	}
}

function parseWords(raw: unknown): AnalyzedWord[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter(
		(w): w is AnalyzedWord =>
			Boolean(w) && typeof (w as AnalyzedWord).word === "string" && typeof (w as AnalyzedWord).meaning === "string",
	);
}

const TOPICS = Object.keys(TOPIC_LABELS) as ArticleTopic[];

/** Shape a stored article for one user: hide words already in their collection. */
export function toArticleView(row: ArticleRow, saved: Set<string>): DailyArticleView {
	const words: AnalyzedWord[] = [];
	const skippedSaved: string[] = [];
	for (const w of parseWords(row.words)) {
		if (saved.has(w.word.toLowerCase()) || saved.has(w.surface?.toLowerCase() ?? "")) skippedSaved.push(w.word);
		else if (words.length < MAX_SHOWN_WORDS) words.push(w);
	}
	return {
		date: row.date,
		title: row.title,
		source: row.source,
		url: row.url,
		topic: TOPICS.includes(row.topic as ArticleTopic) ? (row.topic as ArticleTopic) : "general",
		description: row.description,
		publishedAt: row.publishedAt?.toISOString() ?? null,
		imageUrl: row.imageUrl,
		readingMinutes: row.readingMinutes,
		words,
		skippedSaved,
		engine: row.engine === "ai" || row.engine === "dictionary" ? row.engine : "none",
	};
}

export async function getDailyArticle(
	userId: string,
	opts: { now?: Date; fetchFn?: typeof fetch } = {},
): Promise<DailyArticleView> {
	const row = await ensureDailyArticle(opts);
	const saved = await prisma.word.findMany({ where: { userId }, select: { word: true } });
	return toArticleView(row, new Set(saved.map((w) => w.word.toLowerCase())));
}

/** Test hook: reset in-process state between test cases. */
export function _resetArticleState() {
	inflight.clear();
	lastFailure = null;
}
