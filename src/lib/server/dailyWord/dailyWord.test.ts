import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DictEntry } from "$lib/types";
import { fakeFetch, jsonResponse } from "../../../test/fakeDb";

const { db, lookupWord, getRelations } = await vi.hoisted(async () => {
	const { createFakeDb } = await import("../../../test/fakeDb");
	return { db: createFakeDb(), lookupWord: vi.fn(), getRelations: vi.fn() };
});
vi.mock("$lib/prisma", () => ({ prisma: db }));
vi.mock("$lib/server/dictionary", async (orig) => ({
	...(await orig<typeof import("$lib/server/dictionary")>()),
	lookupWord,
}));
vi.mock("$lib/server/relations", () => ({ getRelations }));

const { getDailyWord, peekDailyWord, DailyWordUnavailableError, buildDetails } = await import("./index");
const { WORD_POOL } = await import("./pool");

const DAY1 = new Date("2026-11-30T08:00:00Z");
const DAY1_LATER = new Date("2026-11-30T22:30:00Z");
const DAY2 = new Date("2026-12-01T08:00:00Z");
const noNetwork = fakeFetch([]);

function entry(word: string): DictEntry[] {
	return [
		{
			word,
			phonetic: "/test/",
			meanings: [
				{
					partOfSpeech: "adjective",
					definitions: [
						{ definition: `meaning of ${word}`, example: `an example with ${word}` },
						{ definition: `second meaning of ${word}` },
					],
				},
				{ partOfSpeech: "interjection", definitions: [{ definition: "ignored" }] },
			],
		},
	];
}

async function saveWords(userId: string, words: string[]) {
	for (const word of words) await db.word.create({ data: { userId, word, meanings: [] } });
}

beforeEach(() => {
	db.reset();
	lookupWord.mockReset().mockImplementation(async (w: string) => entry(w));
	getRelations.mockReset().mockResolvedValue({ synonyms: ["kind"], antonyms: ["cruel"], complete: true });
});

describe("Word of the Day selection", () => {
	it("picks a pool word, stores the full entry and returns it with relations", async () => {
		const w = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		expect(WORD_POOL.map((p) => p.word)).toContain(w.word);
		expect(w).toMatchObject({
			date: "2026-11-30",
			source: "dictionary",
			inCollection: false,
			phonetic: "/test/",
			synonyms: ["kind"],
			antonyms: ["cruel"],
		});
		// Only noun/verb/adjective/adverb senses are kept
		expect(w.meanings).toEqual([
			{
				pos: "adjective",
				definitions: [`meaning of ${w.word}`, `second meaning of ${w.word}`],
				examples: [`an example with ${w.word}`],
			},
		]);
		expect(db.dailyWord.rows).toHaveLength(1);
	});

	it("never suggests a word the user already saved", async () => {
		const remaining = WORD_POOL[17]!.word;
		await saveWords("u1", WORD_POOL.map((p) => p.word).filter((w) => w !== remaining));
		const w = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		expect(w.word).toBe(remaining);
	});

	it("avoids repeating words shown on earlier days", async () => {
		const seen = new Set<string>();
		for (let d = 1; d <= 20; d++) {
			const now = new Date(Date.UTC(2026, 10, d, 9));
			const w = await getDailyWord("u1", { now, fetchFn: noNetwork });
			expect(seen.has(w.word)).toBe(false);
			seen.add(w.word);
		}
	});

	it("gives different users their own word", async () => {
		const words = new Set<string>();
		for (const u of ["a", "b", "c", "d", "e"]) words.add((await getDailyWord(u, { now: DAY1, fetchFn: noNetwork })).word);
		expect(words.size).toBeGreaterThan(1);
	});

	it("skips candidates the dictionary doesn't know", async () => {
		lookupWord.mockImplementationOnce(async () => null).mockImplementationOnce(async () => null);
		const w = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		expect(lookupWord).toHaveBeenCalledTimes(3);
		expect(w.word).toBe(lookupWord.mock.calls[2]![0]);
	});

	it("discovers related words via Datamuse once the pool is exhausted", async () => {
		await saveWords("u1", WORD_POOL.map((p) => p.word));
		const fetchFn = fakeFetch([
			[
				"api.datamuse.com/words?ml=",
				() =>
					jsonResponse([
						{ word: "house", tags: ["f:500"] }, // too common
						{ word: "obstreperous", tags: ["f:0.4"] }, // in band
						{ word: "zzyzx", tags: ["f:0.001"] }, // too rare
					]),
			],
		]);
		const w = await getDailyWord("u1", { now: DAY1, fetchFn });
		expect(w.word).toBe("obstreperous");
	});

	it("reports a friendly error when every candidate is already saved", async () => {
		await saveWords("u1", WORD_POOL.map((p) => p.word));
		await expect(getDailyWord("u1", { now: DAY1, fetchFn: noNetwork })).rejects.toBeInstanceOf(DailyWordUnavailableError);
	});
});

describe("Word of the Day consistency", () => {
	it("returns the same word all day without re-selecting", async () => {
		const first = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		const calls = lookupWord.mock.calls.length;
		const again = await getDailyWord("u1", { now: DAY1_LATER, fetchFn: noNetwork });
		expect(again.word).toBe(first.word);
		expect(again.meanings).toEqual(first.meanings);
		expect(lookupWord.mock.calls.length).toBe(calls); // served from the database
		expect(db.dailyWord.rows).toHaveLength(1);
	});

	it("stays the same even if upstream data changes later in the day", async () => {
		const first = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		lookupWord.mockImplementation(async () => {
			throw new Error("dictionary down");
		});
		const again = await getDailyWord("u1", { now: DAY1_LATER, fetchFn: noNetwork });
		expect(again).toEqual(first);
	});

	it("changes on the next UTC day", async () => {
		const today = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		const tomorrow = await getDailyWord("u1", { now: DAY2, fetchFn: noNetwork });
		expect(tomorrow.date).toBe("2026-12-01");
		expect(tomorrow.word).not.toBe(today.word);
	});

	it("creates a single row when several requests arrive at once", async () => {
		const results = await Promise.all(
			[1, 2, 3].map(() => getDailyWord("u1", { now: DAY1, fetchFn: noNetwork })),
		);
		expect(new Set(results.map((r) => r.word)).size).toBe(1);
		expect(db.dailyWord.rows).toHaveLength(1);
	});

	it("uses the row another server instance created first (unique-constraint race)", async () => {
		const realCreate = db.dailyWord.create.bind(db.dailyWord);
		const spy = vi.spyOn(db.dailyWord, "create").mockImplementationOnce(async (args) => {
			// Another instance wins the race with a different word
			await realCreate({ data: { ...args.data, word: "winner", details: { meanings: [] } } });
			return realCreate(args); // → P2002
		});
		const w = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		expect(spy).toHaveBeenCalledTimes(1);
		expect(w.word).toBe("winner");
		expect(db.dailyWord.rows).toHaveLength(1);
	});
});

describe("Word of the Day — saved state and fallbacks", () => {
	it("reports when the user has since saved today's word", async () => {
		const w = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		expect(w.inCollection).toBe(false);
		await saveWords("u1", [w.word]);
		expect((await getDailyWord("u1", { now: DAY1_LATER, fetchFn: noNetwork })).inCollection).toBe(true);
	});

	it("falls back to the bundled definition when the dictionary is down, then upgrades", async () => {
		lookupWord.mockImplementation(async () => {
			throw new Error("dictionary down");
		});
		const offline = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		const pool = WORD_POOL.find((p) => p.word === offline.word)!;
		expect(offline.source).toBe("offline");
		expect(offline.meanings).toEqual([{ pos: pool.pos, definitions: [pool.definition], examples: [] }]);
		// Stopped after the first network failure instead of hammering the API
		expect(lookupWord).toHaveBeenCalledTimes(1);

		lookupWord.mockImplementation(async (w: string) => entry(w));
		const upgraded = await getDailyWord("u1", { now: DAY1_LATER, fetchFn: noNetwork });
		expect(upgraded.word).toBe(offline.word); // same word, richer details
		expect(upgraded.source).toBe("dictionary");
		expect(upgraded.meanings[0]!.examples).toHaveLength(1);
	});

	it("peekDailyWord only reads, never selects", async () => {
		expect(await peekDailyWord("u1", DAY1)).toBeNull();
		expect(db.dailyWord.rows).toHaveLength(0);
		const w = await getDailyWord("u1", { now: DAY1, fetchFn: noNetwork });
		expect(await peekDailyWord("u1", DAY1_LATER)).toBe(w.word);
	});

	it("buildDetails caps definitions/examples and finds phonetics in either field", () => {
		const d = buildDetails(
			[
				{
					word: "x",
					phonetics: [{}, { text: "/eks/" }],
					meanings: [
						{
							partOfSpeech: "noun",
							definitions: Array.from({ length: 6 }, (_, i) => ({ definition: `d${i}`, example: `e${i}` })),
						},
					],
				},
			],
			{ synonyms: [], antonyms: [] },
		);
		expect(d.phonetic).toBe("/eks/");
		expect(d.meanings[0]!.definitions).toEqual(["d0", "d1", "d2"]);
		expect(d.meanings[0]!.examples).toEqual(["e0", "e1", "e2"]);
	});
});
