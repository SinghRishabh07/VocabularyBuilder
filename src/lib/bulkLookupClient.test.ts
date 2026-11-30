import { describe, expect, it } from "vitest";
import type { BulkLookupItem } from "$lib/types";
import { jsonResponse } from "../test/fakeDb";
import { runBulkLookup, saveInBatches, type LookupCacheEntry } from "./bulkLookupClient";

const item = (word: string, query = word): BulkLookupItem => ({
	query,
	word,
	inCollection: false,
	phonetic: null,
	meanings: [{ pos: "noun", definitions: [`def ${word}`], examples: [] }],
	synonyms: [],
	antonyms: [],
});

type Call = { url: string; body: { words: unknown[] } };

/** Fake /api/lookup/bulk: words starting with "x" are not found. */
function lookupApi(opts: { failBatch?: number; status?: number } = {}) {
	const calls: Call[] = [];
	const fn = (async (url: string, init: RequestInit) => {
		const body = JSON.parse(String(init.body)) as { words: string[] };
		calls.push({ url, body });
		if (opts.failBatch === calls.length) {
			if (opts.status) return jsonResponse({ error: "Slow down" }, opts.status);
			throw new TypeError("network down");
		}
		return jsonResponse({
			results: body.words.filter((w) => !w.startsWith("x")).map((w) => item(w)),
			notFound: body.words.filter((w) => w.startsWith("x")),
			failed: [],
			invalid: [],
		});
	}) as unknown as typeof fetch;
	return { fn, calls };
}

const words = (n: number, prefix = "w") => Array.from({ length: n }, (_, i) => `${prefix}${String.fromCharCode(97 + (i % 26))}${Math.floor(i / 26)}`);

describe("runBulkLookup", () => {
	it("sends words in chunks of 20 and reports progress", async () => {
		const api = lookupApi();
		const progress: number[] = [];
		const list = words(45);
		const r = await runBulkLookup(list, { fetchFn: api.fn, onProgress: (d) => progress.push(d) });
		expect(api.calls.map((c) => c.body.words.length)).toEqual([20, 20, 5]);
		expect(progress).toEqual([0, 20, 40, 45]);
		expect(r.results).toHaveLength(45);
	});

	it("skips not-found words and keeps input order", async () => {
		const api = lookupApi();
		const r = await runBulkLookup(["alpha", "xmisspelt", "beta"], { fetchFn: api.fn });
		expect(r.results.map((x) => x.word)).toEqual(["alpha", "beta"]);
		expect(r.notFound).toEqual(["xmisspelt"]);
	});

	it("doesn't re-fetch words already in the cache", async () => {
		const api = lookupApi();
		const cache = new Map<string, LookupCacheEntry>();
		await runBulkLookup(["alpha", "beta"], { fetchFn: api.fn, cache });
		await runBulkLookup(["alpha", "beta", "gamma"], { fetchFn: api.fn, cache });
		expect(api.calls.map((c) => c.body.words)).toEqual([["alpha", "beta"], ["gamma"]]);
	});

	it("a failed chunk doesn't stop the others; its words are marked for retry", async () => {
		const api = lookupApi({ failBatch: 1 });
		const list = words(25);
		const r = await runBulkLookup(list, { fetchFn: api.fn });
		expect(r.failed).toEqual(list.slice(0, 20));
		expect(r.results.map((x) => x.word)).toEqual(list.slice(20));
	});

	it("stops on a rate limit and reports the message", async () => {
		const api = lookupApi({ failBatch: 1, status: 429 });
		const r = await runBulkLookup(words(45), { fetchFn: api.fn });
		expect(api.calls).toHaveLength(1);
		expect(r.error).toBe("Slow down");
		expect(r.failed).toHaveLength(45);
	});

	it("can be cancelled between chunks", async () => {
		const api = lookupApi();
		let n = 0;
		const r = await runBulkLookup(words(60), { fetchFn: api.fn, isCancelled: () => ++n > 1 });
		expect(api.calls).toHaveLength(1);
		expect(r.cancelled).toBe(true);
		expect(r.results).toHaveLength(20);
	});

	it("collapses inputs that resolve to the same headword", async () => {
		const fn = (async () =>
			jsonResponse({ results: [item("colour", "colour"), item("colour", "color")], notFound: [], failed: [] })) as unknown as typeof fetch;
		const r = await runBulkLookup(["colour", "color"], { fetchFn: fn });
		expect(r.results.map((x) => x.word)).toEqual(["colour"]);
	});
});

describe("saveInBatches", () => {
	it("saves in batches of 30 with synonyms/antonyms, aggregating created and skipped", async () => {
		const sent: { word: string; synonyms?: string[] }[][] = [];
		const fn = (async (_url: string, init: RequestInit) => {
			const batch = (JSON.parse(String(init.body)) as { words: { word: string }[] }).words;
			sent.push(batch);
			return jsonResponse({
				created: batch.filter((w) => w.word !== "wa0").map((w) => ({ id: w.word, word: w.word })),
				skipped: batch.filter((w) => w.word === "wa0").map((w) => w.word),
				invalid: [],
				failed: [],
			});
		}) as unknown as typeof fetch;
		const items = words(35).map((w) => ({ ...item(w), synonyms: ["s"] }));
		const r = await saveInBatches(items, { fetchFn: fn });
		expect(sent.map((b) => b.length)).toEqual([30, 5]);
		expect(sent[0]![0]!.synonyms).toEqual(["s"]);
		expect(r.created).toHaveLength(34);
		expect(r.skipped).toEqual(["wa0"]);
		expect(r.failed).toEqual([]);
	});

	it("keeps going when one batch fails and reports exactly which words failed", async () => {
		let n = 0;
		const fn = (async (_url: string, init: RequestInit) => {
			const batch = (JSON.parse(String(init.body)) as { words: { word: string }[] }).words;
			if (++n === 1) return jsonResponse({ error: "boom" }, 500);
			return jsonResponse({ created: batch.map((w) => ({ id: w.word, word: w.word })), skipped: [], invalid: [], failed: ["wz0"] });
		}) as unknown as typeof fetch;
		const items = words(35).map((w) => item(w));
		const r = await saveInBatches(items, { fetchFn: fn });
		expect(r.failed).toEqual([...items.slice(0, 30).map((i) => i.word), "wz0"]);
		expect(r.created).toHaveLength(5);
	});
});
