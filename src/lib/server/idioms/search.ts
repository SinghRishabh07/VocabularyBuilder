/**
 * Find the dictionary form of an idiom typed in a different way:
 * "pulling my leg" → "pull someone's leg", "it's a piece of cake" → "piece of cake".
 *
 * Uses Wiktionary's search API (the largest free idiom dictionary; no key) and
 * only accepts a result whose *key words* match the query exactly, ignoring
 * filler words (the, my, someone's…) and inflections — so a search for
 * "the ball is in my court" never returns the page for just "ball".
 */
import { isMultiWord, PHRASE_FILLER } from "$lib/phrases";
import { groupKey, IRREGULAR } from "$lib/server/analyzer/text";
import { fetchWithTimeout } from "$lib/server/daily";
import { lookupWordDetailed } from "$lib/server/dictionary";
import type { DictEntry } from "$lib/types";

const SEARCH_URL = "https://en.wiktionary.org/w/api.php";
const USER_AGENT = "VocabVault/1.0 (vocabulary learning app; dictionary lookup)";
const TIMEOUT_MS = 6000;
const MAX_CANDIDATES = 5;
const CACHE_TTL_MS = 1000 * 60 * 60 * 6;
const CACHE_MAX = 500;

/** Key words of a phrase, lemmatized: "Pulling my leg!" → ["pull", "leg"] */
export function phraseKeyWords(text: string): string[] {
	return (text.toLowerCase().replace(/[‘’ʼ]/g, "'").match(/[\p{L}']+/gu) ?? [])
		.map((w) => w.replace(/^'+|'+$/g, ""))
		.filter((w) => w && !PHRASE_FILLER.has(w))
		.map((w) => groupKey(IRREGULAR[w] ?? w.replace(/'s$/, "")));
}

/** Same key words both ways (order-insensitive) — the title is the same idiom, not a related one. */
export function isSameIdiom(query: string, title: string): boolean {
	if (!isMultiWord(title)) return false;
	const q = new Set(phraseKeyWords(query));
	const t = new Set(phraseKeyWords(title));
	if (!q.size || q.size !== t.size) return false;
	for (const k of q) if (!t.has(k)) return false;
	return true;
}

const searchCache = new Map<string, { at: number; titles: string[] }>();

/** Wiktionary page titles matching the query (null when the search API is unavailable). */
export async function searchWiktionaryTitles(query: string, fetchFn: typeof fetch = fetch): Promise<string[] | null> {
	const key = query.toLowerCase().trim();
	const hit = searchCache.get(key);
	if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.titles;
	const params = new URLSearchParams({
		action: "query",
		list: "search",
		srsearch: key,
		srnamespace: "0",
		srlimit: "10",
		format: "json",
	});
	try {
		const res = await fetchWithTimeout(fetchFn, `${SEARCH_URL}?${params}`, TIMEOUT_MS, {
			headers: { Accept: "application/json", "User-Agent": USER_AGENT, "Api-User-Agent": USER_AGENT },
		});
		if (!res.ok) return null;
		const data = (await res.json()) as { query?: { search?: { title?: string }[] } };
		const titles = (data.query?.search ?? []).map((r) => r.title ?? "").filter(Boolean);
		if (searchCache.size >= CACHE_MAX) {
			const oldest = searchCache.keys().next().value;
			if (oldest !== undefined) searchCache.delete(oldest);
		}
		searchCache.set(key, { at: Date.now(), titles });
		return titles;
	} catch {
		return null;
	}
}

export type IdiomMatch = {
	/** Dictionary form to show and save, e.g. "pull someone's leg" */
	phrase: string;
	entries: DictEntry[];
};

/**
 * Look up an idiom that wasn't found as typed. Returns null when nothing
 * matching was found (or the search API was unavailable).
 */
export async function findIdiom(query: string, fetchFn: typeof fetch = fetch): Promise<IdiomMatch | null> {
	if (!isMultiWord(query) || !phraseKeyWords(query).length) return null;
	const titles = await searchWiktionaryTitles(query, fetchFn);
	if (!titles) return null;

	const candidates = titles.filter((t) => isSameIdiom(query, t)).slice(0, MAX_CANDIDATES);
	for (const title of candidates) {
		try {
			const r = await lookupWordDetailed(title, fetchFn);
			if (!r.entries?.length) continue;
			// "spilled the beans" (an inflected entry) → save the base idiom "spill the beans"
			const base = r.entries[0]!.baseForm;
			const phrase = (base && isMultiWord(base) ? base : title).toLowerCase();
			const entries = r.entries.map(({ baseForm: _base, ...e }) => ({ ...e, word: phrase }));
			return { phrase, entries };
		} catch {
			return null; // dictionaries unreachable — let the caller report that
		}
	}
	return null;
}

/** Test hook */
export function _clearIdiomSearchCache() {
	searchCache.clear();
}
