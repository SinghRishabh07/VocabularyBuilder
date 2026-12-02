/**
 * Idiom / phrase helpers shared by the browser and server.
 */
import type { MeaningType, PosKey } from "$lib/types";

const POS: PosKey[] = ["noun", "verb", "adjective", "adverb"];

/**
 * Map a dictionary part-of-speech label to what we store. Idioms that work
 * like a verb/noun/… ("break the ice" = verb) keep that; sentence-level
 * labels ("Phrase", "Proverb", "Idiom", "Prepositional phrase") become "phrase".
 */
export function toMeaningType(pos: string | null | undefined): MeaningType {
	const p = (pos ?? "").toLowerCase().trim();
	if ((POS as string[]).includes(p)) return p as PosKey;
	if (/phrase|idiom|proverb|saying/.test(p)) return "phrase";
	return "noun";
}

/** Labels a dictionary uses for multi-word expressions */
export function isPhraseLabel(pos: string | null | undefined): boolean {
	return /phrase|idiom|proverb|saying/i.test(pos ?? "");
}

/** More than one word ("break the ice", "no pain, no gain") */
export function isMultiWord(text: string): boolean {
	return /\S\s+\S/.test(text.trim());
}

/** Small words that don't identify an idiom ("the", "my", "someone's"…) */
export const PHRASE_FILLER = new Set(
	`a an the of to in on at by for with from and or but is are was were be been it it's its
	my your his her our their one's someone someone's somebody somebody's something one oneself
	yourself himself herself themselves myself me you him them us i we he she they this that`
		.split(/\s+/)
		.filter(Boolean),
);
