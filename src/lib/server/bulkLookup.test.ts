import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFetch, jsonResponse } from "../../test/fakeDb";

const { db } = await vi.hoisted(async () => {
	const { createFakeDb } = await import("../../test/fakeDb");
	return { db: createFakeDb() };
});
vi.mock("$lib/prisma", () => ({ prisma: db }));

const { bulkLookup } = await import("./bulkLookup");

beforeEach(() => db.reset());

const entry = (word: string, pos = "adjective", extra: Record<string, unknown> = {}) => [
	{
		word,
		phonetic: `/${word}/`,
		meanings: [
			{
				partOfSpeech: pos,
				synonyms: [`${word}-syn`.replace("-", "")],
				antonyms: [],
				definitions: [{ definition: `meaning of ${word}`, example: `${word} in a sentence` }],
			},
		],
		...extra,
	},
];

/** Dictionary: known words return entries; "zzerror*" words fail; others 404. Datamuse: empty. */
function dictionary(known: Record<string, unknown>) {
	return fakeFetch([
		[/api\.datamuse\.com/, () => jsonResponse([])],
		[
			/dictionaryapi\.dev\/api\/v2\/entries\/en\//,
			(url) => {
				const w = decodeURIComponent(url.split("/").pop()!);
				if (w.startsWith("zzerror")) return new Response("down", { status: 500 });
				return known[w] ? jsonResponse(known[w]) : jsonResponse({ title: "No Definitions Found" }, 404);
			},
		],
	]);
}

describe("bulkLookup", () => {
	it("returns full details for found words and skips unknown ones without guessing", async () => {
		const fetchFn = dictionary({ blkalpha: entry("blkalpha"), blkbeta: entry("blkbeta", "noun") });
		const r = await bulkLookup("u1", ["blkalpha", "blkmisspeled", "blkbeta"], { fetchFn });
		expect(r.results.map((x) => x.word)).toEqual(["blkalpha", "blkbeta"]); // input order kept
		expect(r.notFound).toEqual(["blkmisspeled"]);
		expect(r.failed).toEqual([]);
		expect(r.results[0]).toMatchObject({
			query: "blkalpha",
			phonetic: "/blkalpha/",
			inCollection: false,
			meanings: [{ pos: "adjective", definitions: ["meaning of blkalpha"], examples: ["blkalpha in a sentence"] }],
			synonyms: ["blkalphasyn"],
		});
	});

	it("reports upstream failures separately so they can be retried, without losing other words", async () => {
		vi.useFakeTimers();
		// Every dictionary errors for "zzerror…" words → retryable failure, not "not found"
		const base = dictionary({ blkgamma: entry("blkgamma") });
		const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) =>
			String(input).includes("zzerror") ? new Response("down", { status: 503 }) : base(input, init)) as typeof fetch;
		const p = bulkLookup("u1", ["zzerrorone", "blkgamma"], { fetchFn });
		await vi.runAllTimersAsync();
		const r = await p;
		vi.useRealTimers();
		expect(r.failed).toEqual(["zzerrorone"]);
		expect(r.results.map((x) => x.word)).toEqual(["blkgamma"]);
	});

	it("marks words already in the user's collection", async () => {
		await db.word.create({ data: { userId: "u1", word: "blkdelta", meanings: [] } });
		await db.word.create({ data: { userId: "other", word: "blkepsilon", meanings: [] } });
		const fetchFn = dictionary({ blkdelta: entry("blkdelta"), blkepsilon: entry("blkepsilon") });
		const r = await bulkLookup("u1", ["blkdelta", "blkepsilon"], { fetchFn });
		expect(r.results.map((x) => [x.word, x.inCollection])).toEqual([
			["blkdelta", true],
			["blkepsilon", false],
		]);
	});

	it("shows a headword once when two inputs resolve to it, and skips entries with no usable senses", async () => {
		const fetchFn = dictionary({
			blkcolour: entry("blkcolour"),
			blkcolor: entry("blkcolour"),
			blkwow: entry("blkwow", "interjection"),
		});
		const r = await bulkLookup("u1", ["blkcolour", "blkcolor", "blkwow"], { fetchFn });
		expect(r.results.map((x) => x.word)).toEqual(["blkcolour"]);
		expect(r.notFound).toEqual(["blkwow"]);
	});

	it("limits concurrent dictionary requests", async () => {
		let inFlight = 0;
		let peak = 0;
		const base = dictionary(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`blkconc${i}x`, entry(`blkconc${i}x`)])));
		const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const isDict = String(input).includes("dictionaryapi");
			if (isDict) peak = Math.max(peak, ++inFlight);
			await new Promise((r) => setTimeout(r, 5));
			try {
				return await base(input, init);
			} finally {
				if (isDict) inFlight--;
			}
		}) as typeof fetch;
		const words = Array.from({ length: 12 }, (_, i) => `blkconc${i}x`);
		const r = await bulkLookup("u1", words, { fetchFn, concurrency: 3 });
		expect(r.results).toHaveLength(12);
		expect(peak).toBeLessThanOrEqual(3);
	});

	it("caches dictionary responses across lookups", async () => {
		const fetchFn = dictionary({ blkcached: entry("blkcached") });
		await bulkLookup("u1", ["blkcached"], { fetchFn });
		const before = fetchFn.calls.filter((c) => c.includes("dictionaryapi")).length;
		await bulkLookup("u1", ["blkcached"], { fetchFn });
		expect(fetchFn.calls.filter((c) => c.includes("dictionaryapi")).length).toBe(before);
	});
});
