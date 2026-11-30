/**
 * Bulk Word Lookup: dictionary entries + synonyms/antonyms for many words.
 *
 * Reuses the cached, rate-limit-aware dictionary client and the relations
 * service. Words run with bounded concurrency; each word succeeds or fails on
 * its own, so one bad word never sinks the rest.
 */
import { prisma } from "$lib/prisma";
import { mapLimit } from "$lib/server/async";
import { entriesToDetails, lookupWordDetailed } from "$lib/server/dictionary";
import { getRelations } from "$lib/server/relations";
import type { BulkLookupItem, BulkLookupResponse } from "$lib/types";

/** Parallel dictionary lookups per request (the free API rate-limits bursts) */
export const BULK_CONCURRENCY = 4;

type Outcome =
	| { kind: "found"; item: BulkLookupItem }
	| { kind: "notFound"; word: string; suggestion?: string }
	| { kind: "failed"; word: string };

export async function bulkLookup(
	userId: string,
	words: string[],
	{ fetchFn = fetch, concurrency = BULK_CONCURRENCY }: { fetchFn?: typeof fetch; concurrency?: number } = {},
): Promise<BulkLookupResponse> {
	const outcomes = await mapLimit(words, concurrency, async (word): Promise<Outcome> => {
		let lookup;
		try {
			lookup = await lookupWordDetailed(word, fetchFn);
		} catch {
			// Every dictionary unreachable / rate-limited — worth retrying later, not "not a word"
			return { kind: "failed", word };
		}
		const entries = lookup.entries;
		if (!entries) return { kind: "notFound", word, suggestion: lookup.suggestion };
		const headword = entries[0]!.word.toLowerCase().trim() || word;
		const relations = await getRelations(headword, { entries, fetchFn });
		const details = entriesToDetails(entries, relations);
		// e.g. only interjection senses — nothing we can save
		if (!details.meanings.length) return { kind: "notFound", word };
		const { baseForm, source } = entries[0]!;
		return {
			kind: "found",
			item: {
				query: word,
				word: headword,
				inCollection: false,
				...details,
				...(baseForm && baseForm !== headword ? { baseForm } : {}),
				...(source ? { source } : {}),
			},
		};
	});

	const results: BulkLookupItem[] = [];
	const notFound: string[] = [];
	const failed: string[] = [];
	const suggestions: Record<string, string> = {};
	const seenHeadwords = new Set<string>();
	for (const o of outcomes) {
		if (o.kind === "found") {
			// Two inputs can resolve to the same headword — show it once
			if (seenHeadwords.has(o.item.word)) continue;
			seenHeadwords.add(o.item.word);
			results.push(o.item);
		} else if (o.kind === "notFound") {
			notFound.push(o.word);
			if (o.suggestion) suggestions[o.word] = o.suggestion;
		} else failed.push(o.word);
	}

	if (results.length) {
		const saved = await prisma.word.findMany({
			where: { userId, word: { in: results.map((r) => r.word) } },
			select: { word: true },
		});
		const savedSet = new Set(saved.map((s) => s.word));
		for (const r of results) r.inCollection = savedSet.has(r.word);
	}
	return { results, notFound, failed, ...(Object.keys(suggestions).length ? { suggestions } : {}) };
}
