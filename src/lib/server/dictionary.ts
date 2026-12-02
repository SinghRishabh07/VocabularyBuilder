import type {
	DailyWordDetails,
	DailyWordMeaning,
	DictEntry,
	PosKey,
	SearchResult,
	WordRelations,
	MeaningType,
	WordKind,
} from "$lib/types";

import { isMultiWord, isPhraseLabel } from "$lib/phrases";
import { IRREGULAR } from "$lib/server/analyzer/text";
import { DEFAULT_SOURCES, pointerTarget } from "$lib/server/dictionarySources";

const VALID_POS: PosKey[] = ["noun", "verb", "adjective", "adverb"];

/**
 * Multi-source dictionary lookup used by every feature (Lookup, Bulk Lookup,
 * Word of the Day, relations, text analyzer).
 *
 * Sources are tried in order (see dictionarySources.ts): dictionaryapi.dev →
 * Datamuse → Wiktionary. A word is "not found" only when every source that
 * answered said so; if sources fail (network, rate limit) that is reported as
 * DictionaryUnavailableError instead — never as "not a word".
 */
export class DictionaryUnavailableError extends Error {}

export type LookupResult = {
	entries: DictEntry[] | null;
	/** A source explicitly listed the input as a misspelling of this word */
	suggestion?: string;
};

export type LookupOptions = {
	/**
	 * true (default): try every source — for interactive lookups.
	 * false: skip the rate-limited last-resort source — for bulk text analysis,
	 * which probes many candidate forms.
	 */
	thorough?: boolean;
	/** Test hook */
	sources?: typeof DEFAULT_SOURCES;
};

const FOUND_TTL_MS = 1000 * 60 * 60 * 24;
/** Shorter: dictionaries add words, and a wrong "not found" shouldn't stick for long */
const NOT_FOUND_TTL_MS = 1000 * 60 * 60 * 2;
const CACHE_MAX = 2000;

type CacheEntry = { at: number; ttl: number; result: LookupResult; thorough: boolean };
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<LookupResult>>();

function remember(key: string, result: LookupResult, thorough: boolean) {
	if (cache.size >= CACHE_MAX) {
		// Map preserves insertion order — drop the oldest entry
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) cache.delete(oldest);
	}
	const ttl = result.entries ? FOUND_TTL_MS : NOT_FOUND_TTL_MS;
	cache.set(key, { at: Date.now(), ttl, result, thorough });
}

/** Lowercase, trim, unify apostrophes/dashes and spacing: "Don’t " → "don't". */
export function normalizeLookupKey(word: string): string {
	return word
		.normalize("NFC")
		.replace(/[‘’ʼ`]/g, "'")
		.replace(/[‐‑–—]/g, "-")
		.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")
		.replace(/\s+/g, " ")
		.toLowerCase();
}

/** Most common pointer target among definitions, if at least half point somewhere. */
function dominantPointer(entries: DictEntry[], word: string): { target: string | null; pointerOnly: boolean } {
	const defs = entries.flatMap((e) => e.meanings.flatMap((m) => m.definitions));
	const phrase = isMultiWord(word);
	const targets = defs.map((d) => pointerTarget(d.definition, { phrase }));
	const counts = new Map<string, number>();
	for (const t of targets) if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
	const [target, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
	return {
		target: target && n * 2 >= defs.length ? target : null,
		pointerOnly: defs.length > 0 && targets.every(Boolean),
	};
}

type Resolved = { result: LookupResult; cacheable: boolean };

async function resolve(
	word: string,
	fetchFn: typeof fetch,
	thorough: boolean,
	sources: typeof DEFAULT_SOURCES,
	depth: number,
): Promise<Resolved> {
	const active = sources.filter((s) => thorough || !s.thorough);
	const irregularBase = IRREGULAR[word];
	let errors = 0;

	for (const [i, source] of active.entries()) {
		// Fallback sources return unrelated homographs for irregular forms
		// ("mice" → a dialect verb), so ask them about the base word instead
		const query = i > 0 && irregularBase && depth === 0 ? irregularBase : word;
		const r = await source.fn(query, fetchFn);
		if (r.status === "error") {
			errors++;
			console.warn(`[dictionary] ${r.reason} (word: "${query}")`);
			continue;
		}
		if (r.status === "notFound") {
			// An explicit "misspelling of X" is a dictionary's verdict — stop here
			if (r.misspellingOf) return { result: { entries: null, suggestion: r.misspellingOf }, cacheable: true };
			continue;
		}

		// Keep the source's own headword unless we asked about a different (base) word
		let entries = query !== word ? r.entries.map((e) => ({ ...e, word, baseForm: query })) : r.entries;
		const { target, pointerOnly } = dominantPointer(entries, word);
		const headword = entries[0]!.word.toLowerCase();
		const baseForm =
			entries[0]!.baseForm ?? (target && target !== headword ? target : undefined) ?? irregularBase;

		// "geese" → only "plural of goose": show goose's real definitions, keep "geese" as the word
		if (pointerOnly && target && target !== word && depth === 0) {
			try {
				const base = await resolve(target, fetchFn, thorough, sources, depth + 1);
				if (base.result.entries) {
					entries = base.result.entries.map((e) => ({ ...e, word, baseForm: target }));
					return { result: { entries }, cacheable: true };
				}
			} catch {
				/* keep the pointer definitions */
			}
		}
		if (baseForm && baseForm !== headword) entries = entries.map((e) => ({ ...e, baseForm }));
		return { result: { entries }, cacheable: true };
	}

	if (errors === active.length) {
		throw new DictionaryUnavailableError("The dictionary is unavailable right now. Please try again shortly.");
	}
	// Some sources said "not found", others couldn't be reached: report not found, but don't cache it
	return { result: { entries: null }, cacheable: errors === 0 };
}

/**
 * Entries for `word` from the first source that knows it, `entries: null` when
 * no source does (with `suggestion` if it's a known misspelling). Throws
 * DictionaryUnavailableError only when no source could be reached.
 */
export async function lookupWordDetailed(
	word: string,
	fetchFn: typeof fetch = fetch,
	{ thorough = true, sources = DEFAULT_SOURCES }: LookupOptions = {},
): Promise<LookupResult> {
	const key = normalizeLookupKey(word);
	if (!key) return { entries: null };

	const hit = cache.get(key);
	// A "not found" from a quick lookup isn't final for a thorough one
	if (hit && Date.now() - hit.at < hit.ttl && (hit.result.entries || hit.thorough || !thorough)) {
		return hit.result;
	}

	const flightKey = `${key}|${thorough}`;
	let pending = inflight.get(flightKey);
	if (!pending) {
		pending = resolve(key, fetchFn, thorough, sources, 0)
			.then(({ result, cacheable }) => {
				if (cacheable) remember(key, result, thorough);
				return result;
			})
			.finally(() => inflight.delete(flightKey));
		inflight.set(flightKey, pending);
	}
	return pending;
}

/**
 * Returns all dictionary entries for `word`, `null` when the word is unknown,
 * and throws only when the dictionaries are unreachable (so callers can tell
 * "not a word" apart from "dictionary unavailable").
 */
export async function lookupWord(
	word: string,
	fetchFn: typeof fetch = fetch,
	opts: LookupOptions = {},
): Promise<DictEntry[] | null> {
	return (await lookupWordDetailed(word, fetchFn, opts)).entries;
}

/** Test hook */
export function _clearDictionaryCache() {
	cache.clear();
	inflight.clear();
}

/**
 * Shape a dictionary response for the Lookup card: the first entry, up to two
 * definitions per part of speech, and the first example (saved with the word
 * and used for fill-in-the-blank revision).
 */
/**
 * Is this entry an idiom/phrase (as opposed to a word or a plain compound like
 * "ice cream")? Multi-word, and either labelled idiomatic, a phrase/proverb,
 * or used as a verb/adjective/adverb phrase ("break the ice", "under the weather").
 */
export function detectKind(entries: DictEntry[]): WordKind {
	const entry = entries[0];
	if (!entry || !isMultiWord(entry.word)) return "word";
	const meanings = entries.flatMap((e) => e.meanings);
	if (meanings.some((m) => isPhraseLabel(m.partOfSpeech))) return "idiom";
	if (meanings.some((m) => m.definitions.some((d) => /\bidiom(atic)?\b|\bfigurative(ly)?\b/i.test(d.definition)))) {
		return "idiom";
	}
	// Multi-word nouns are usually compounds; verb/adjective/adverb phrases are idiomatic
	return meanings.every((m) => m.partOfSpeech.toLowerCase() === "noun") ? "word" : "idiom";
}

export function entriesToSearchResult(entries: DictEntry[]): NonNullable<SearchResult> {
	const entry = entries[0]!;
	return {
		word: entry.word,
		kind: detectKind(entries),
		...(entry.source ? { source: entry.source } : {}),
		...(entry.baseForm ? { baseForm: entry.baseForm } : {}),
		allMeanings: entry.meanings.map((m) => ({
			pos: m.partOfSpeech,
			definitions: m.definitions.slice(0, 2).map((d) => d.definition),
			examples: m.definitions
				.map((d) => d.example)
				.filter((e): e is string => Boolean(e))
				.slice(0, 1),
		})),
	};
}

/**
 * Group a dictionary entry by part of speech: ≤3 groups, ≤3 definitions/examples each.
 * Phrase/proverb senses are kept (as "phrase") only for multi-word expressions.
 */
export function entriesToDetails(entries: DictEntry[], relations: WordRelations): DailyWordDetails {
	const byPos = new Map<MeaningType, DailyWordMeaning>();
	const multiWord = isMultiWord(entries[0]?.word ?? "");
	for (const e of entries) {
		for (const m of e.meanings ?? []) {
			const label = m.partOfSpeech?.toLowerCase() ?? "";
			const pos: MeaningType | null = VALID_POS.includes(label as PosKey)
				? (label as PosKey)
				: multiWord && isPhraseLabel(label)
					? "phrase"
					: null;
			if (!pos) continue;
			const group = byPos.get(pos) ?? { pos, definitions: [], examples: [] };
			for (const d of m.definitions ?? []) {
				if (d.definition && group.definitions.length < 3) group.definitions.push(d.definition.trim());
				if (d.example && group.examples.length < 3) group.examples.push(d.example.trim());
			}
			if (group.definitions.length) byPos.set(pos, group);
		}
	}
	const phonetic =
		entries.find((e) => e.phonetic)?.phonetic ??
		entries.flatMap((e) => e.phonetics ?? []).find((p) => p.text)?.text ??
		null;
	return {
		phonetic,
		meanings: [...byPos.values()].slice(0, 3),
		synonyms: relations.synonyms,
		antonyms: relations.antonyms,
	};
}
