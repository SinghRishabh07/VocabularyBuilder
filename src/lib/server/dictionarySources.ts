/**
 * Dictionary sources, each normalized to the dictionaryapi.dev entry shape.
 *
 *  - dictionaryapi.dev: richest entries (examples, phonetics, synonyms) — primary.
 *  - Datamuse (`md=d`): WordNet + Wiktionary glosses; very broad coverage,
 *    one fast request, no key, generous limits — secondary.
 *  - Wiktionary REST: broadest coverage incl. examples, but rate-limits
 *    aggressively — last resort.
 *
 * Every source reports `found`, `notFound` (optionally "this is a misspelling
 * of X"), or `error` (network / rate limit / bad response). Callers must never
 * treat `error` as "the word doesn't exist".
 */
import { fetchWithTimeout } from "$lib/server/daily";
import { htmlToText } from "$lib/server/html";
import type { DictEntry, DictMeaning, DictSource } from "$lib/types";

export type SourceResult =
	| { status: "found"; entries: DictEntry[] }
	| { status: "notFound"; misspellingOf?: string }
	| { status: "error"; reason: string };

export type DictionarySourceFn = (word: string, fetchFn: typeof fetch) => Promise<SourceResult>;

const TIMEOUT_MS = 6000;
const USER_AGENT = "VocabVault/1.0 (vocabulary learning app; dictionary lookup)";
const DICTIONARYAPI_RETRY_MS = [600];

// ── Definition text classification ─────────────────────────

// "[regions] standard spelling of", "alternative form of", "British spelling of" …
const VARIANT_PREFIX = "(?:[\\w ,.-]{0,80}?\\s)?(?:standard spelling|alternative spelling|alternative form|spelling)";
const INFLECTION_PREFIX =
	"(?:(?:simple )?past(?: tense)?(?: and past participle)?|past participle|present participle(?: and gerund)?|gerund|third-person singular(?: simple)?(?: present)?(?: indicative)?(?: form)?|plural(?: form)?|comparative(?: form| degree)?|superlative(?: form| degree)?)";

const MISSPELLING_RE = /^\s*(?:\([^)]*\)\s*)?(?:common |obsolete |nonstandard |archaic )?(?:misspelling|misconstruction|eye dialect spelling|obsolete spelling|nonstandard spelling|archaic spelling) of ([\p{L}'-]+)/iu;
const POINTER_RE = new RegExp(
	`^\\s*(?:\\([^)]*\\)\\s*)?(?:${VARIANT_PREFIX}|${INFLECTION_PREFIX}) of ([\\p{L}'-]+(?: [\\p{L}'-]+)*)`,
	"iu",
);

/** "Misspelling of receive." → "receive" */
export function misspellingTarget(definition: string): string | null {
	return definition.match(MISSPELLING_RE)?.[1]?.toLowerCase() ?? null;
}

/** "plural of goose" / "simple past of run" / "Commonwealth standard spelling of color" → target word */
export function pointerTarget(definition: string, { phrase = false }: { phrase?: boolean } = {}): string | null {
	if (misspellingTarget(definition)) return null;
	const target = definition.match(POINTER_RE)?.[1]?.toLowerCase();
	if (!target) return null;
	// Words point at a word ("comparative degree of good and well" → good);
	// idioms point at an idiom ("simple past of spill the beans")
	return phrase ? target : target.split(" ")[0]!;
}

/** Reject wiki/template markup and other non-definitions that leak into some sources. */
export function isUsableDefinition(d: string): boolean {
	const t = d.trim();
	if (t.length < 3 || t.length > 600) return false;
	if (/[|{}]|thumb\b|upright=|\[\[|=\s*\d/.test(t)) return false;
	return /\p{L}/u.test(t);
}

function cleanDefinition(d: string): string {
	return d
		.replace(/\s*\[[^\]]*$/, "") // Datamuse appends "[target's gloss…" (unterminated)
		.replace(/\.mw-parser-output[^}]*\}/g, "") // leaked TemplateStyles CSS
		.replace(/\s+/g, " ")
		.replace(/\s+([,.;:!?)])/g, "$1") // "A job , task" (gaps left by stripped links)
		.replace(/\(\s+/g, "(")
		.trim();
}

/** Drop duplicate definitions (case/punctuation-insensitive) within each part of speech. */
export function dedupeEntries(entries: DictEntry[]): DictEntry[] {
	const seen = new Set<string>();
	return entries
		.map((e) => ({
			...e,
			meanings: e.meanings
				.map((m) => ({
					...m,
					definitions: m.definitions.filter((d) => {
						const k = `${m.partOfSpeech}|${d.definition.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()}`;
						if (seen.has(k)) return false;
						seen.add(k);
						return true;
					}),
				}))
				.filter((m) => m.definitions.length),
		}))
		.filter((e) => e.meanings.length);
}

/**
 * Misspelling check across a whole result: if any sense is labelled
 * "misspelling of X", the word is treated as not found (suggesting X) — we
 * never accept a known misspelling as a vocabulary word.
 */
function misspellingIn(meanings: DictMeaning[]): string | null {
	for (const m of meanings) for (const d of m.definitions) {
		const t = misspellingTarget(d.definition);
		if (t) return t;
	}
	return null;
}

function tag(entries: DictEntry[], source: DictSource): DictEntry[] {
	return entries.map((e) => ({ ...e, source }));
}

// ── dictionaryapi.dev ─────────────────────────────────────

export const dictionaryApiSource: DictionarySourceFn = async (word, fetchFn) => {
	const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
	for (let attempt = 0; ; attempt++) {
		let res: Response;
		try {
			res = await fetchWithTimeout(fetchFn, url, TIMEOUT_MS, { headers: { Accept: "application/json" } });
		} catch (err) {
			return { status: "error", reason: `dictionaryapi: ${(err as Error).message}` };
		}
		if (res.status === 404) return { status: "notFound" };
		// Rate-limited bursts: one short retry, then let the next source answer
		if ((res.status === 429 || res.status === 503) && attempt < DICTIONARYAPI_RETRY_MS.length) {
			await new Promise((r) => setTimeout(r, DICTIONARYAPI_RETRY_MS[attempt]));
			continue;
		}
		if (!res.ok) return { status: "error", reason: `dictionaryapi: HTTP ${res.status}` };
		try {
			const data = (await res.json()) as DictEntry[];
			if (!Array.isArray(data) || !data.length) return { status: "notFound" };
			const entries = dedupeEntries(
				data.map((e) => ({
					...e,
					meanings: (e.meanings ?? []).map((m) => ({
						...m,
						definitions: (m.definitions ?? []).filter((d) => d.definition && isUsableDefinition(d.definition)),
					})),
				})),
			);
			if (!entries.length) return { status: "notFound" };
			const miss = misspellingIn(entries.flatMap((e) => e.meanings));
			if (miss) return { status: "notFound", misspellingOf: miss };
			return { status: "found", entries: tag(entries, "dictionaryapi") };
		} catch {
			return { status: "error", reason: "dictionaryapi: invalid response" };
		}
	}
};

// ── Datamuse ──────────────────────────────────────────────

const DATAMUSE_POS: Record<string, string> = { n: "noun", v: "verb", adj: "adjective", adv: "adverb" };

export const datamuseSource: DictionarySourceFn = async (word, fetchFn) => {
	let data: { word?: string; defs?: string[]; defHeadword?: string }[];
	try {
		const res = await fetchWithTimeout(
			fetchFn,
			`https://api.datamuse.com/words?sp=${encodeURIComponent(word)}&md=dp&max=1`,
			TIMEOUT_MS,
			{ headers: { Accept: "application/json" } },
		);
		if (!res.ok) return { status: "error", reason: `datamuse: HTTP ${res.status}` };
		data = await res.json();
	} catch (err) {
		return { status: "error", reason: `datamuse: ${(err as Error).message}` };
	}
	const hit = Array.isArray(data) ? data[0] : undefined;
	// `sp=` can return a *different* word (spelling match) — only exact matches count
	if (!hit || hit.word?.toLowerCase() !== word.toLowerCase() || !hit.defs?.length) return { status: "notFound" };

	const byPos = new Map<string, DictMeaning>();
	for (const raw of hit.defs) {
		const [posTag, ...rest] = raw.split("\t");
		// Lower-case tags are dictionary senses; "N" etc. come from encyclopedic sources
		const pos = DATAMUSE_POS[posTag ?? ""];
		const definition = cleanDefinition(rest.join(" "));
		if (!pos || !isUsableDefinition(definition)) continue;
		const m = byPos.get(pos) ?? { partOfSpeech: pos, definitions: [] };
		m.definitions.push({ definition });
		byPos.set(pos, m);
	}
	const meanings = [...byPos.values()];
	if (!meanings.length) return { status: "notFound" };
	const miss = misspellingIn(meanings);
	if (miss) return { status: "notFound", misspellingOf: miss };

	const headword = hit.defHeadword?.toLowerCase();
	const entry: DictEntry = { word: word.toLowerCase(), meanings, source: "datamuse" };
	// Datamuse returns the lemma's glosses for regular inflections ("lollygagging" → lollygag)
	if (headword && headword !== entry.word) entry.baseForm = headword;
	return { status: "found", entries: dedupeEntries([entry]) };
};

// ── Wiktionary ────────────────────────────────────────────

type WiktionaryDefinition = { definition?: string; examples?: string[]; parsedExamples?: { example?: string }[] };
type WiktionarySection = { partOfSpeech?: string; language?: string; definitions?: WiktionaryDefinition[] };

export const wiktionarySource: DictionarySourceFn = async (word, fetchFn) => {
	let data: Record<string, WiktionarySection[]>;
	try {
		const res = await fetchWithTimeout(
			fetchFn,
			`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word.replace(/ /g, "_"))}`,
			TIMEOUT_MS,
			{ headers: { Accept: "application/json", "User-Agent": USER_AGENT, "Api-User-Agent": USER_AGENT } },
		);
		if (res.status === 404) return { status: "notFound" };
		if (!res.ok) return { status: "error", reason: `wiktionary: HTTP ${res.status}` };
		data = await res.json();
	} catch (err) {
		return { status: "error", reason: `wiktionary: ${(err as Error).message}` };
	}
	const sections = (data?.en ?? []).filter((s) => !s.language || s.language === "English");
	const meanings: DictMeaning[] = [];
	for (const s of sections) {
		const pos = s.partOfSpeech?.toLowerCase().trim() ?? "";
		const definitions = (s.definitions ?? [])
			.map((d) => {
				const definition = cleanDefinition(htmlToText(d.definition ?? ""));
				const exampleHtml = d.parsedExamples?.[0]?.example ?? d.examples?.[0];
				const example = exampleHtml ? cleanDefinition(htmlToText(exampleHtml)) : undefined;
				return { definition, ...(example ? { example } : {}) };
			})
			.filter((d) => isUsableDefinition(d.definition));
		if (pos && definitions.length) meanings.push({ partOfSpeech: pos, definitions });
	}
	if (!meanings.length) return { status: "notFound" };
	const miss = misspellingIn(meanings);
	if (miss) return { status: "notFound", misspellingOf: miss };
	return { status: "found", entries: dedupeEntries([{ word: word.toLowerCase(), meanings, source: "wiktionary" }]) };
};

export const DEFAULT_SOURCES: { name: DictSource; fn: DictionarySourceFn; thorough?: boolean }[] = [
	{ name: "dictionaryapi", fn: dictionaryApiSource },
	{ name: "datamuse", fn: datamuseSource },
	// Rate-limits quickly — only for interactive lookups, not bulk text analysis
	{ name: "wiktionary", fn: wiktionarySource, thorough: true },
];
