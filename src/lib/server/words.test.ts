import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = await vi.hoisted(async () => {
	const { createFakeDb } = await import("../../test/fakeDb");
	return { db: createFakeDb() };
});
vi.mock("$lib/prisma", () => ({ prisma: db }));

const { saveWordsForUser, relationsFromPayload } = await import("./words");

beforeEach(() => db.reset());

describe("saveWordsForUser — synonyms & antonyms", () => {
	it("persists sanitized synonyms and antonyms and marks relations as fetched", async () => {
		const res = await saveWordsForUser("u1", [
			{
				word: "Benevolent",
				meanings: [{ pos: "adjective", definitions: ["well meaning and kindly"], examples: ["a benevolent smile"] }],
				synonyms: ["Kind", "kind", "charitable", "benevolent", "<script>"],
				antonyms: ["malevolent", "charitable"],
			},
		]);
		expect(res.created).toHaveLength(1);
		const row = db.word.rows[0]!;
		expect(row.word).toBe("benevolent");
		expect(row.synonyms).toEqual(["kind", "charitable"]);
		// a word can't be both a synonym and an antonym
		expect(row.antonyms).toEqual(["malevolent"]);
		expect(row.relationsFetchedAt).toBeInstanceOf(Date);
		expect(row.meanings[0].examples[0].dictionaryExample).toBe("a benevolent smile");
	});

	it("keeps the old payload shape working (no relations → empty lists, enriched later)", async () => {
		const res = await saveWordsForUser("u1", [
			{ word: "laconic", meanings: [{ pos: "adjective", definitions: ["using very few words"] }] },
		]);
		expect(res.created).toHaveLength(1);
		const row = db.word.rows[0]!;
		expect(row.synonyms).toEqual([]);
		expect(row.antonyms).toEqual([]);
		expect(row.relationsFetchedAt).toBeNull();
	});

	it("treats explicitly empty lists as 'looked up, none found'", () => {
		expect(relationsFromPayload({ word: "x", meanings: [], synonyms: [], antonyms: [] }).fetched).toBe(true);
		expect(relationsFromPayload({ word: "x", meanings: [] }).fetched).toBe(false);
	});

	it("still skips words that are already saved", async () => {
		await saveWordsForUser("u1", [{ word: "ubiquitous", meanings: [{ pos: "adjective", definitions: ["everywhere"] }] }]);
		const res = await saveWordsForUser("u1", [
			{ word: "ubiquitous", meanings: [{ pos: "adjective", definitions: ["everywhere"] }], synonyms: ["omnipresent"] },
		]);
		expect(res.skipped).toEqual(["ubiquitous"]);
		expect(db.word.rows).toHaveLength(1);
	});

	it("one failing word doesn't prevent the rest of the batch from saving", async () => {
		const realCreate = db.word.create.bind(db.word);
		vi.spyOn(db.word, "create").mockImplementation(async (args) => {
			if (args.data.word === "broken") throw new Error("disk full");
			return realCreate(args);
		});
		vi.spyOn(console, "error").mockImplementation(() => {});
		const res = await saveWordsForUser("u1", [
			{ word: "alpha", meanings: [{ pos: "noun", definitions: ["a"] }] },
			{ word: "broken", meanings: [{ pos: "noun", definitions: ["b"] }] },
			{ word: "gamma", meanings: [{ pos: "noun", definitions: ["c"] }] },
		]);
		expect(res.created.map((c) => c.word)).toEqual(["alpha", "gamma"]);
		expect(res.failed).toEqual(["broken"]);
		expect(db.word.rows.map((r) => r.word)).toEqual(["alpha", "gamma"]);
	});

	it("saves idioms with their kind, phrase meanings and inner punctuation", async () => {
		const res = await saveWordsForUser("u1", [
			{
				word: "No pain, no gain.",
				kind: "idiom",
				meanings: [{ pos: "Proverb", definitions: ["Hard work brings results."], examples: ["No pain, no gain!"] }],
			},
			{ word: "break the ice", kind: "idiom", meanings: [{ pos: "verb", definitions: ["To ease tension."] }] },
		]);
		expect(res.created.map((c) => c.word)).toEqual(["no pain, no gain", "break the ice"]);
		expect(db.word.rows[0]).toMatchObject({ kind: "idiom", meanings: [{ type: "phrase" }] });
		expect(db.word.rows[1]).toMatchObject({ kind: "idiom", meanings: [{ type: "verb" }] });
	});

	it("defaults to kind 'word' (existing callers unchanged)", async () => {
		await saveWordsForUser("u1", [{ word: "lucid", meanings: [{ pos: "adjective", definitions: ["clear"] }] }]);
		expect(db.word.rows[0]!.kind).toBe("word");
	});
});

