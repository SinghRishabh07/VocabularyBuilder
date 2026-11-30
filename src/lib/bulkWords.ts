/**
 * Parsing for Bulk Word Lookup — shared by the page (live preview) and the API
 * (validation), so both agree on what counts as a word.
 */

/** Max words per lookup run (the page sends them to the API in chunks) */
export const MAX_BULK_WORDS = 200;
/** Words per API request — keeps each request short and lets the UI show progress */
export const BULK_CHUNK_SIZE = 20;

export type ParsedWordList = {
	/** Normalized (lowercase, trimmed), unique, in input order */
	words: string[];
	/** Tokens that aren't plausible words (digits inside, symbols, too long) */
	invalid: string[];
	/** Words that appeared more than once (each listed once) */
	duplicates: string[];
	/** Valid unique words dropped because the list exceeded `max` */
	overLimit: number;
};

const WORD_RE = /^\p{L}+(?:['-]\p{L}+)*$/u;
const MAX_WORD_LEN = 45;

/**
 * Split on new lines, commas, spaces (and semicolons/tabs/pipes), strip
 * surrounding punctuation such as quotes or list numbering ("1.", "•"), then
 * lowercase and de-duplicate. Misspellings are NOT corrected here — the
 * dictionary decides what exists.
 */
export function parseWordList(input: string, max = MAX_BULK_WORDS): ParsedWordList {
	const words: string[] = [];
	const invalid: string[] = [];
	const duplicates = new Set<string>();
	const seen = new Set<string>();
	let overLimit = 0;

	for (const raw of input.split(/[\s,;|]+/u)) {
		const token = raw
			.normalize("NFC")
			.replace(/[‘’ʼ]/g, "'")
			.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "") // "1." · "“word”" · "word." · "•"
			.toLowerCase();
		if (!token) continue; // pure numbering / punctuation
		if (token.length > MAX_WORD_LEN || !WORD_RE.test(token)) {
			if (!invalid.includes(raw)) invalid.push(raw);
			continue;
		}
		if (seen.has(token)) {
			duplicates.add(token);
			continue;
		}
		seen.add(token);
		if (words.length >= max) {
			overLimit++;
			continue;
		}
		words.push(token);
	}
	return { words, invalid, duplicates: [...duplicates], overLimit };
}

export function chunk<T>(items: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}
