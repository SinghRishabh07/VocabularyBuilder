/**
 * Browser-side orchestration for Bulk Word Lookup (kept out of the .svelte
 * file so it can be unit-tested with a fake fetch).
 */
import { BULK_CHUNK_SIZE, chunk } from "$lib/bulkWords";
import type { AddWordPayload, BulkLookupItem, BulkLookupResponse, SaveWordsResponse } from "$lib/types";

/** Batch size of POST /api/words (server MAX_BATCH) */
export const SAVE_BATCH_SIZE = 30;

/** Remembered per word for this page session: avoids re-fetching on resubmit. */
export type LookupCacheEntry =
	| { status: "found"; item: BulkLookupItem }
	| { status: "notFound"; suggestion?: string };

export type BulkRunResult = {
	results: BulkLookupItem[];
	notFound: string[];
	/** Known misspellings: input → the word a dictionary says was meant */
	suggestions: Record<string, string>;
	failed: string[];
	cancelled: boolean;
	/** Set when the server refused (e.g. rate limit) — remaining words were not tried */
	error: string | null;
};

export async function runBulkLookup(
	words: string[],
	{
		fetchFn = fetch,
		cache = new Map<string, LookupCacheEntry>(),
		onProgress,
		isCancelled = () => false,
	}: {
		fetchFn?: typeof fetch;
		cache?: Map<string, LookupCacheEntry>;
		onProgress?: (done: number, total: number) => void;
		isCancelled?: () => boolean;
	} = {},
): Promise<BulkRunResult> {
	const failed = new Set<string>();
	const toFetch = words.filter((w) => !cache.has(w));
	let done = words.length - toFetch.length;
	let cancelled = false;
	let error: string | null = null;
	onProgress?.(done, words.length);

	const batches = chunk(toFetch, BULK_CHUNK_SIZE);
	for (let b = 0; b < batches.length; b++) {
		const batch = batches[b]!;
		if (isCancelled()) {
			cancelled = true;
			break;
		}
		try {
			const res = await fetchFn("/api/lookup/bulk", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ words: batch }),
			});
			const body = (await res.json().catch(() => null)) as (BulkLookupResponse & { error?: string }) | null;
			if (!res.ok || !body) {
				if (res.status === 429 || res.status === 401) {
					// Stop: retrying the remaining batches would fail the same way
					error = body?.error ?? "Too many lookups — please try again in a few minutes.";
					for (const w of batches.slice(b).flat()) failed.add(w);
					break;
				}
				throw new Error(body?.error ?? `HTTP ${res.status}`);
			}
			for (const item of body.results) {
				cache.set(item.query, { status: "found", item });
			}
			for (const w of body.notFound) {
				const suggestion = body.suggestions?.[w];
				cache.set(w, suggestion ? { status: "notFound", suggestion } : { status: "notFound" });
			}
			for (const w of body.failed) failed.add(w);
		} catch {
			// This batch failed (network) — keep going with the next one
			for (const w of batch) failed.add(w);
		}
		done += batch.length;
		onProgress?.(Math.min(done, words.length), words.length);
	}

	const results: BulkLookupItem[] = [];
	const notFound: string[] = [];
	const suggestions: Record<string, string> = {};
	const seen = new Set<string>();
	for (const w of words) {
		const c = cache.get(w);
		if (c?.status === "found") {
			if (seen.has(c.item.word)) continue;
			seen.add(c.item.word);
			results.push(c.item);
		} else if (c?.status === "notFound") {
			notFound.push(w);
			if (c.suggestion) suggestions[w] = c.suggestion;
		}
	}
	return { results, notFound, suggestions, failed: words.filter((w) => failed.has(w)), cancelled, error };
}

export function toAddPayload(item: BulkLookupItem): AddWordPayload {
	return {
		word: item.word,
		meanings: item.meanings.map((m) => ({ pos: m.pos, definitions: m.definitions, examples: m.examples })),
		synonyms: item.synonyms,
		antonyms: item.antonyms,
	};
}

export type BulkSaveResult = { created: string[]; skipped: string[]; failed: string[] };

/** Save in batches; a failed batch is reported and the rest still go through. */
export async function saveInBatches(
	items: BulkLookupItem[],
	{ fetchFn = fetch }: { fetchFn?: typeof fetch } = {},
): Promise<BulkSaveResult> {
	const out: BulkSaveResult = { created: [], skipped: [], failed: [] };
	for (const batch of chunk(items, SAVE_BATCH_SIZE)) {
		try {
			const res = await fetchFn("/api/words", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ words: batch.map(toAddPayload) }),
			});
			const body = (await res.json().catch(() => null)) as (SaveWordsResponse & { error?: string }) | null;
			if (!res.ok || !body) throw new Error(body?.error ?? `HTTP ${res.status}`);
			out.created.push(...body.created.map((c) => c.word));
			out.skipped.push(...body.skipped);
			out.failed.push(...(body.failed ?? []), ...body.invalid);
		} catch {
			out.failed.push(...batch.map((b) => b.word));
		}
	}
	return out;
}
