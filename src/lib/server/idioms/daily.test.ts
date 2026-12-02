import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DictEntry } from "$lib/types";
import { fakeFetch, jsonResponse } from "../../../test/fakeDb";

const { db, lookupWordDetailed } = await vi.hoisted(async () => {
	const { createFakeDb } = await import("../../../test/fakeDb");
	return { db: createFakeDb(), lookupWordDetailed: vi.fn() };
});
vi.mock("$lib/prisma", () => ({ prisma: db }));
vi.mock("$lib/server/dictionary", async (orig) => ({
	...(await orig<typeof import("$lib/server/dictionary")>()),
	lookupWordDetailed,
}));

const { getDailyIdioms, buildIdiom, DailyIdiomsUnavailableError, IDIOMS_PER_DAY } = await import("./daily");
const { IDIOM_POOL } = await import("./pool");

const DAY1 = new Date("2026-12-02T08:00:00Z");
const DAY1_LATER = new Date("2026-12-02T23:00:00Z");
const noNetwork = fakeFetch([]);
const POOL = new Set(IDIOM_POOL.map((p) => p.phrase));

const dictEntry = (phrase: string, pos = "Verb"): DictEntry[] => [
	{ word: phrase, source: "wiktionary", meanings: [{ partOfSpeech: pos, definitions: [{ definition: `(idiomatic) meaning of ${phrase}`, example: `They ${phrase} often.` }] }] },
];

beforeEach(() => {
	db.reset();
	lookupWordDetailed.mockReset().mockImplementation(async (p: string) => ({ entries: dictEntry(p) }));
});

describe("Daily Idioms", () => {
	it("gives five idioms from the pool with dictionary definitions and a usage example", async () => {
		const v = await getDailyIdioms("u1", { now: DAY1, fetchFn: noNetwork });
		expect(v.date).toBe("2026-12-02");
		expect(v.idioms).toHaveLength(IDIOMS_PER_DAY);
		for (const i of v.idioms) {
			expect(POOL.has(i.phrase)).toBe(true);
			expect(i.source).toBe("dictionary");
			expect(i.meanings[0]!.definitions[0]).toBe(`(idiomatic) meaning of ${i.phrase}`);
			const curated = IDIOM_POOL.find((p) => p.phrase === i.phrase)!;
			expect(i.examples[0]).toBe(curated.example); // curated example first
			expect(i.inCollection).toBe(false);
		}
		expect(new Set(v.idioms.map((i) => i.phrase)).size).toBe(5);
	});

	it("stays the same all day without new lookups", async () => {
		const first = await getDailyIdioms("u1", { now: DAY1, fetchFn: noNetwork });
		const calls = lookupWordDetailed.mock.calls.length;
		const again = await getDailyIdioms("u1", { now: DAY1_LATER, fetchFn: noNetwork });
		expect(again.idioms.map((i) => i.phrase)).toEqual(first.idioms.map((i) => i.phrase));
		expect(lookupWordDetailed.mock.calls.length).toBe(calls);
		expect(db.dailyIdioms.rows).toHaveLength(1);
	});

	it("never repeats idioms on later days", async () => {
		const seen = new Set<string>();
		for (let d = 1; d <= 10; d++) {
			const v = await getDailyIdioms("u1", { now: new Date(Date.UTC(2026, 11, d, 9)), fetchFn: noNetwork });
			for (const i of v.idioms) {
				expect(seen.has(i.phrase)).toBe(false);
				seen.add(i.phrase);
			}
		}
		expect(seen.size).toBe(50);
	});

	it("skips idioms the user already saved, and marks ones saved later", async () => {
		const keep = IDIOM_POOL.slice(0, 7).map((p) => p.phrase);
		for (const p of IDIOM_POOL.map((x) => x.phrase).filter((x) => !keep.includes(x))) {
			await db.word.create({ data: { userId: "u1", word: p, kind: "idiom", meanings: [] } });
		}
		const v = await getDailyIdioms("u1", { now: DAY1, fetchFn: noNetwork });
		for (const i of v.idioms) expect(keep).toContain(i.phrase);

		await db.word.create({ data: { userId: "u1", word: v.idioms[0]!.phrase, kind: "idiom", meanings: [] } });
		const again = await getDailyIdioms("u1", { now: DAY1_LATER, fetchFn: noNetwork });
		expect(again.idioms[0]!.inCollection).toBe(true);
		expect(again.idioms[1]!.inCollection).toBe(false);
	});

	it("falls back to curated meanings when the dictionaries are unreachable", async () => {
		const { DictionaryUnavailableError } = await import("$lib/server/dictionary");
		lookupWordDetailed.mockRejectedValue(new DictionaryUnavailableError("down"));
		const v = await getDailyIdioms("u1", { now: DAY1, fetchFn: noNetwork });
		expect(v.idioms).toHaveLength(5);
		expect(lookupWordDetailed).toHaveBeenCalledTimes(1); // stopped after the first failure
		for (const i of v.idioms) {
			const curated = IDIOM_POOL.find((p) => p.phrase === i.phrase)!;
			expect(i).toMatchObject({ source: "curated", meanings: [{ pos: curated.pos, definitions: [curated.meaning] }] });
		}
	});

	it("discovers idioms from Wiktionary once the pool is used up", async () => {
		for (const p of IDIOM_POOL) await db.word.create({ data: { userId: "u1", word: p.phrase, kind: "idiom", meanings: [] } });
		const fetchFn = fakeFetch([
			[
				"list=categorymembers",
				() =>
					jsonResponse({
						query: {
							categorymembers: [
								{ title: "hair of the dog" },
								{ title: "Hallmark moment" }, // proper noun — skipped
								{ title: "halcyon days" },
								{ title: "hair-raising" }, // single word — skipped
								{ title: "hale and hearty" },
								{ title: "half a mind" },
								{ title: "hang fire" },
								{ title: "happy medium" },
							],
						},
					}),
			],
		]);
		lookupWordDetailed.mockImplementation(async (p: string) =>
			p === "happy medium" ? { entries: null } : { entries: dictEntry(p, "Noun") },
		);
		const v = await getDailyIdioms("u1", { now: DAY1, fetchFn });
		const phrases = v.idioms.map((i) => i.phrase).sort();
		expect(phrases).toEqual(["hair of the dog", "halcyon days", "hale and hearty", "half a mind", "hang fire"]);
		expect(v.idioms.every((i) => i.source === "dictionary")).toBe(true);
	});

	it("reports a friendly error when nothing is left to show", async () => {
		for (const p of IDIOM_POOL) await db.word.create({ data: { userId: "u1", word: p.phrase, kind: "idiom", meanings: [] } });
		await expect(getDailyIdioms("u1", { now: DAY1, fetchFn: noNetwork })).rejects.toBeInstanceOf(DailyIdiomsUnavailableError);
	});

	it("creates a single set when requests arrive together", async () => {
		const [a, b] = await Promise.all([
			getDailyIdioms("u1", { now: DAY1, fetchFn: noNetwork }),
			getDailyIdioms("u1", { now: DAY1, fetchFn: noNetwork }),
		]);
		expect(a.idioms.map((i) => i.phrase)).toEqual(b.idioms.map((i) => i.phrase));
		expect(db.dailyIdioms.rows).toHaveLength(1);
	});

	it("buildIdiom keeps phrase/proverb senses and dedupes examples", () => {
		const i = buildIdiom(
			"no pain, no gain",
			[{ word: "no pain, no gain", meanings: [{ partOfSpeech: "Proverb", definitions: [{ definition: "Hard work brings results.", example: "Train hard: no pain, no gain." }] }] }],
			{ phrase: "no pain, no gain", pos: "phrase", meaning: "curated", example: "Train hard: no pain, no gain." },
		);
		expect(i).toEqual({
			phrase: "no pain, no gain",
			meanings: [{ pos: "phrase", definitions: ["Hard work brings results."] }],
			examples: ["Train hard: no pain, no gain."],
			source: "dictionary",
		});
		expect(buildIdiom("unknown thing", null, null)).toBeNull();
		// A dictionary "example" that is just the idiom isn't shown
		const bare = buildIdiom("hang in there", [{ word: "hang in there", meanings: [{ partOfSpeech: "verb", definitions: [{ definition: "To persevere.", example: "hang in there" }] }] }], null);
		expect(bare?.examples).toEqual([]);
	});
});
