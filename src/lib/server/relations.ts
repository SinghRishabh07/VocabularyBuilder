/**
 * Synonyms & antonyms.
 *
 * Primary source is the dictionary entry we already fetch (dictionaryapi.dev
 * lists relations per meaning and per definition). Those lists are often
 * sparse, so they are topped up from Datamuse (free, no API key, WordNet-based).
 * Every upstream failure is swallowed — relations are a nice-to-have and must
 * never break a lookup, a save or a revision session.
 */
import { prisma } from "$lib/prisma";
import { lookupWord } from "$lib/server/dictionary";
import { fetchWithTimeout } from "$lib/server/daily";
import type { DictEntry, WordRelations } from "$lib/types";

export const MAX_RELATIONS = 12;
const MIN_SYNONYMS = 4;
const DATAMUSE = "https://api.datamuse.com/words";
const TIMEOUT_MS = 4000;
const CACHE_MAX = 500;
const CACHE_TTL_MS = 1000 * 60 * 60 * 12;
const RELATION_RE = /^\p{L}[\p{L}' -]*$/u;

/** Lowercase, validate, dedupe and cap a relation list; never includes `self`. */
export function cleanRelations(list: unknown, self = "", max = MAX_RELATIONS): string[] {
	if (!Array.isArray(list)) return [];
	const me = self.toLowerCase().trim();
	const out: string[] = [];
	const seen = new Set<string>();
	for (const raw of list) {
		if (typeof raw !== "string") continue;
		const w = raw.toLowerCase().trim().replace(/\s+/g, " ");
		if (!w || w.length > 40 || w === me || seen.has(w) || !RELATION_RE.test(w)) continue;
		// Phrases longer than three words are definitions, not synonyms
		if (w.split(" ").length > 3) continue;
		seen.add(w);
		out.push(w);
		if (out.length >= max) break;
	}
	return out;
}

/** A word listed as both synonym and antonym is ambiguous — drop it from both. */
function disambiguate(r: WordRelations): WordRelations {
	const ant = new Set(r.antonyms);
	const both = new Set(r.synonyms.filter((s) => ant.has(s)));
	return {
		synonyms: r.synonyms.filter((s) => !both.has(s)),
		antonyms: r.antonyms.filter((a) => !both.has(a)),
	};
}

/** Collect relations from dictionary entries (meaning-level first, then per definition). */
export function relationsFromEntries(entries: DictEntry[] | null | undefined, word: string): WordRelations {
	const syn: string[] = [];
	const ant: string[] = [];
	for (const e of entries ?? []) {
		for (const m of e.meanings ?? []) {
			syn.push(...(m.synonyms ?? []));
			ant.push(...(m.antonyms ?? []));
		}
	}
	for (const e of entries ?? []) {
		for (const m of e.meanings ?? []) {
			for (const d of m.definitions ?? []) {
				syn.push(...(d.synonyms ?? []));
				ant.push(...(d.antonyms ?? []));
			}
		}
	}
	return disambiguate({ synonyms: cleanRelations(syn, word), antonyms: cleanRelations(ant, word) });
}

type CacheEntry = { at: number; value: string[] };
const datamuseCache = new Map<string, CacheEntry>();

/**
 * Datamuse related words. Returns `null` on network/upstream failure so the
 * caller can tell "no relations" apart from "couldn't check".
 */
export async function fetchDatamuse(
	word: string,
	rel: "syn" | "ant",
	fetchFn: typeof fetch = fetch,
): Promise<string[] | null> {
	const key = `${rel}:${word.toLowerCase().trim()}`;
	const hit = datamuseCache.get(key);
	if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
	try {
		const url = `${DATAMUSE}?rel_${rel}=${encodeURIComponent(word.toLowerCase().trim())}&max=20`;
		const res = await fetchWithTimeout(fetchFn, url, TIMEOUT_MS, {
			headers: { Accept: "application/json" },
		});
		if (!res.ok) return null;
		const data = (await res.json()) as { word?: string }[];
		const value = cleanRelations(Array.isArray(data) ? data.map((d) => d.word) : [], word, 20);
		if (datamuseCache.size >= CACHE_MAX) {
			const oldest = datamuseCache.keys().next().value;
			if (oldest !== undefined) datamuseCache.delete(oldest);
		}
		datamuseCache.set(key, { at: Date.now(), value });
		return value;
	} catch {
		return null;
	}
}

const frequencyCache = new Map<string, { at: number; f: number | null }>();

/**
 * How common a word is (occurrences per million words, Datamuse/Google Books).
 * Returns null when unknown or unreachable — callers should treat that as "keep".
 */
export async function fetchWordFrequency(word: string, fetchFn: typeof fetch = fetch): Promise<number | null> {
	const key = word.toLowerCase().trim();
	const hit = frequencyCache.get(key);
	if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.f;
	try {
		const res = await fetchWithTimeout(
			fetchFn,
			`${DATAMUSE}?sp=${encodeURIComponent(key)}&md=f&max=1`,
			TIMEOUT_MS,
			{ headers: { Accept: "application/json" } },
		);
		if (!res.ok) return null;
		const data = (await res.json()) as { word?: string; tags?: string[] }[];
		const first = Array.isArray(data) ? data[0] : undefined;
		const tag = first?.word?.toLowerCase() === key ? first.tags?.find((t) => t.startsWith("f:")) : undefined;
		const f = tag ? Number(tag.slice(2)) : null;
		const value = f !== null && Number.isFinite(f) ? f : null;
		if (frequencyCache.size >= CACHE_MAX) {
			const oldest = frequencyCache.keys().next().value;
			if (oldest !== undefined) frequencyCache.delete(oldest);
		}
		frequencyCache.set(key, { at: Date.now(), f: value });
		return value;
	} catch {
		return null;
	}
}

export type RelationsResult = WordRelations & {
	/** false when an upstream source could not be reached (worth retrying later) */
	complete: boolean;
};

/**
 * Relations for a word. Pass the dictionary `entries` when you already have
 * them; otherwise only Datamuse is used.
 */
export async function getRelations(
	word: string,
	{ entries, fetchFn = fetch }: { entries?: DictEntry[] | null; fetchFn?: typeof fetch } = {},
): Promise<RelationsResult> {
	const base = relationsFromEntries(entries, word);
	let complete = true;

	const [syn, ant] = await Promise.all([
		base.synonyms.length < MIN_SYNONYMS ? fetchDatamuse(word, "syn", fetchFn) : Promise.resolve([]),
		base.antonyms.length === 0 ? fetchDatamuse(word, "ant", fetchFn) : Promise.resolve([]),
	]);
	if (syn === null || ant === null) complete = false;

	const merged = disambiguate({
		synonyms: cleanRelations([...base.synonyms, ...(syn ?? [])], word),
		antonyms: cleanRelations([...base.antonyms, ...(ant ?? [])], word),
	});
	return { ...merged, complete };
}

/**
 * Look up and store relations for saved words that don't have them yet
 * (words saved before this feature, or from the paragraph analyzer).
 * Best-effort: returns what it managed to fetch, keyed by word id.
 */
export async function ensureWordRelations(
	userId: string,
	wordIds: string[],
	{ fetchFn = fetch, limit = 8 }: { fetchFn?: typeof fetch; limit?: number } = {},
): Promise<Map<string, WordRelations>> {
	const result = new Map<string, WordRelations>();
	if (!wordIds.length) return result;
	const pending = await prisma.word.findMany({
		where: { userId, id: { in: wordIds }, relationsFetchedAt: null },
		select: { id: true, word: true },
		take: limit,
	});
	await Promise.all(
		pending.map(async (w) => {
			try {
				let entries: DictEntry[] | null = null;
				let dictionaryOk = true;
				try {
					entries = await lookupWord(w.word, fetchFn);
				} catch {
					dictionaryOk = false;
				}
				const r = await getRelations(w.word, { entries, fetchFn });
				const data: { synonyms: string[]; antonyms: string[]; relationsFetchedAt?: Date } = {
					synonyms: r.synonyms,
					antonyms: r.antonyms,
				};
				// Only mark as checked when every source answered — otherwise retry next time
				if (dictionaryOk && r.complete) data.relationsFetchedAt = new Date();
				if (data.relationsFetchedAt || r.synonyms.length || r.antonyms.length) {
					await prisma.word.update({ where: { id: w.id }, data });
				}
				result.set(w.id, { synonyms: r.synonyms, antonyms: r.antonyms });
			} catch (err) {
				console.warn("[relations] enrichment failed for", w.word, (err as Error).message);
			}
		}),
	);
	return result;
}
