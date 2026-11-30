import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFetch, jsonResponse } from "../../test/fakeDb";

const { db } = await vi.hoisted(async () => {
	const { createFakeDb } = await import("../../test/fakeDb");
	return { db: createFakeDb() };
});
vi.mock("$lib/prisma", () => ({ prisma: db }));

const { cleanRelations, ensureWordRelations, getRelations, relationsFromEntries } = await import("./relations");

beforeEach(() => db.reset());

describe("cleanRelations", () => {
	it("lowercases, dedupes, drops the word itself and invalid entries", () => {
		expect(
			cleanRelations(["Kind", "kind", "benevolent", "  generous ", 42, "", "x".repeat(50), "<b>", "a b c d e"], "benevolent"),
		).toEqual(["kind", "generous"]);
	});

	it("caps the list length and tolerates non-arrays", () => {
		const many = ["terse", "brief", "concise", "curt", "pithy", "succinct", "crisp", "compact"];
		expect(cleanRelations(many, "", 5)).toEqual(many.slice(0, 5));
		expect(cleanRelations(undefined)).toEqual([]);
		expect(cleanRelations("kind")).toEqual([]);
	});
});

describe("relationsFromEntries", () => {
	it("collects meaning- and definition-level relations and removes conflicts", () => {
		const r = relationsFromEntries(
			[
				{
					word: "candid",
					meanings: [
						{
							partOfSpeech: "adjective",
							synonyms: ["frank", "open"],
							antonyms: ["guarded"],
							definitions: [{ definition: "truthful", synonyms: ["honest", "open"], antonyms: ["evasive", "frank"] }],
						},
					],
				},
			],
			"candid",
		);
		// "frank" appears as both synonym and antonym → ambiguous, dropped from both
		expect(r.synonyms).toEqual(["open", "honest"]);
		expect(r.antonyms).toEqual(["guarded", "evasive"]);
	});

	it("handles missing entries", () => {
		expect(relationsFromEntries(null, "x")).toEqual({ synonyms: [], antonyms: [] });
	});
});

describe("getRelations", () => {
	it("tops up sparse dictionary relations from Datamuse", async () => {
		const fetchFn = fakeFetch([
			["rel_syn=laconic", () => jsonResponse([{ word: "terse" }, { word: "concise" }, { word: "brief" }])],
			["rel_ant=laconic", () => jsonResponse([{ word: "verbose" }])],
		]);
		const r = await getRelations("laconic", {
			entries: [{ word: "laconic", meanings: [{ partOfSpeech: "adjective", synonyms: ["succinct"], definitions: [] }] }],
			fetchFn,
		});
		expect(r).toEqual({ synonyms: ["succinct", "terse", "concise", "brief"], antonyms: ["verbose"], complete: true });
	});

	it("skips Datamuse when the dictionary already has enough", async () => {
		const fetchFn = fakeFetch([]);
		const r = await getRelations("garrulous", {
			entries: [
				{
					word: "garrulous",
					meanings: [{ partOfSpeech: "adjective", synonyms: ["talkative", "chatty", "loquacious", "voluble"], antonyms: ["taciturn"], definitions: [] }],
				},
			],
			fetchFn,
		});
		expect(fetchFn.calls).toHaveLength(0);
		expect(r.complete).toBe(true);
		expect(r.antonyms).toEqual(["taciturn"]);
	});

	it("never throws when Datamuse is down, and reports the result as incomplete", async () => {
		const r = await getRelations("obdurate", { entries: null, fetchFn: fakeFetch([]) });
		expect(r).toEqual({ synonyms: [], antonyms: [], complete: false });
	});
});

describe("ensureWordRelations (backward compatibility for older words)", () => {
	it("enriches legacy words without relations and marks them as checked", async () => {
		const legacy = await db.word.create({ data: { userId: "u1", word: "zephyrine", meanings: [] } });
		const fetchFn = fakeFetch([
			["dictionaryapi.dev", () => jsonResponse([{ word: "zephyrine", meanings: [{ partOfSpeech: "adjective", synonyms: ["breezy"], definitions: [{ definition: "like a breeze" }] }] }])],
			["rel_syn=", () => jsonResponse([{ word: "airy" }])],
			["rel_ant=", () => jsonResponse([{ word: "still" }])],
		]);
		const result = await ensureWordRelations("u1", [legacy.id], { fetchFn });
		expect(result.get(legacy.id)).toEqual({ synonyms: ["breezy", "airy"], antonyms: ["still"] });
		const row = db.word.rows.find((r) => r.id === legacy.id)!;
		expect(row.synonyms).toEqual(["breezy", "airy"]);
		expect(row.relationsFetchedAt).toBeInstanceOf(Date);
	});

	it("leaves the word retryable when the upstream APIs are unavailable", async () => {
		const legacy = await db.word.create({ data: { userId: "u1", word: "quiddityx", meanings: [] } });
		await ensureWordRelations("u1", [legacy.id], { fetchFn: fakeFetch([]) });
		expect(db.word.rows.find((r) => r.id === legacy.id)!.relationsFetchedAt).toBeNull();
	});

	it("does not touch other users' words or already-enriched words", async () => {
		const other = await db.word.create({ data: { userId: "u2", word: "alpha", meanings: [] } });
		const done = await db.word.create({ data: { userId: "u1", word: "beta", meanings: [], relationsFetchedAt: new Date() } });
		const fetchFn = fakeFetch([]);
		const result = await ensureWordRelations("u1", [other.id, done.id], { fetchFn });
		expect(result.size).toBe(0);
		expect(fetchFn.calls).toHaveLength(0);
	});
});
