import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, ensureWordRelations } = await vi.hoisted(async () => {
	const { createFakeDb } = await import("../../test/fakeDb");
	return { db: createFakeDb(), ensureWordRelations: vi.fn() };
});
vi.mock("$lib/prisma", () => ({ prisma: db }));
vi.mock("$lib/server/relations", () => ({ ensureWordRelations }));

const { buildRelationQuestion, buildSession, relationDistractors } = await import("./review");

const target = {
	word: "benevolent",
	synonyms: ["kind", "charitable", "generous"],
	antonyms: ["malevolent", "cruel"],
};
const pool = [["laconic", "ephemeral", "ubiquitous", "pragmatic", "kind", "malevolent", "benevolently", "terse"]];

describe("buildRelationQuestion", () => {
	it("synonym question: answer is a synonym, wrong options are not synonyms", () => {
		for (let i = 0; i < 25; i++) {
			const q = buildRelationQuestion(target, "synonym-mcq", pool)!;
			expect(target.synonyms).toContain(q.answer);
			expect(q.options).toHaveLength(4);
			expect(new Set(q.options).size).toBe(4);
			expect(q.options).toContain(q.answer);
			const wrong = q.options.filter((o) => o !== q.answer);
			for (const w of wrong) expect(target.synonyms).not.toContain(w);
			// The word itself and its other forms are never options
			expect(q.options).not.toContain("benevolent");
			expect(q.options).not.toContain("benevolently");
		}
	});

	it("draws the correct answer from the most common synonyms", () => {
		const t = { ...target, synonyms: ["kind", "charitable", "generous", "eleemosynary", "beneficent"] };
		for (let i = 0; i < 30; i++) {
			expect(["kind", "charitable", "generous"]).toContain(buildRelationQuestion(t, "synonym-mcq", pool)!.answer);
		}
	});

	it("includes an antonym as a trap in synonym questions (tests the relationship)", () => {
		const q = buildRelationQuestion(target, "synonym-mcq", pool, () => 0)!;
		expect(q.options.some((o) => target.antonyms.includes(o))).toBe(true);
	});

	it("antonym question: answer is an antonym, a synonym is the trap", () => {
		for (let i = 0; i < 25; i++) {
			const q = buildRelationQuestion(target, "antonym-mcq", pool)!;
			expect(target.antonyms).toContain(q.answer);
			const wrong = q.options.filter((o) => o !== q.answer);
			for (const w of wrong) expect(target.antonyms).not.toContain(w);
			expect(wrong.filter((w) => target.synonyms.includes(w))).toHaveLength(1);
		}
	});

	it("returns null when the word has no relation of that kind", () => {
		expect(buildRelationQuestion({ ...target, antonyms: [] }, "antonym-mcq", pool)).toBeNull();
	});

	it("returns null when there aren't enough safe distractors", () => {
		expect(buildRelationQuestion(target, "synonym-mcq", [["kind", "generous", "laconic"]])).toBeNull();
	});

	it("uses safer tiers first", () => {
		for (let i = 0; i < 10; i++) {
			const q = buildRelationQuestion(target, "synonym-mcq", [["laconic", "ephemeral"], ["terse", "fleeting", "brief"]])!;
			expect(q.options).toEqual(expect.arrayContaining(["laconic", "ephemeral"]));
		}
	});
});

describe("relationDistractors", () => {
	it("skips saved words that are close in meaning to the target", () => {
		const candid = { word: "candid", synonyms: ["frank", "plainspoken"], antonyms: ["guarded"] };
		const tiers = relationDistractors(candid, [
			candid,
			{ word: "pragmatic", synonyms: ["practical", "plainspoken"], antonyms: [] }, // shares a synonym
			{ word: "reticent", synonyms: ["reserved"], antonyms: ["frank"] }, // opposite of a synonym → too close
			{ word: "ephemeral", synonyms: ["fleeting"], antonyms: ["permanent"] },
			{ word: "laconic", synonyms: ["terse"], antonyms: [] },
		]);
		expect(tiers).toEqual([["ephemeral", "laconic"], ["fleeting", "terse"]]);
	});
});

async function addWord(word: string, opts: { synonyms?: string[]; antonyms?: string[]; meaning?: string } = {}) {
	return db.word.create({
		data: {
			userId: "u1",
			word,
			synonyms: opts.synonyms ?? [],
			antonyms: opts.antonyms ?? [],
			relationsFetchedAt: opts.synonyms || opts.antonyms ? new Date() : null,
			meanings: [
				{ type: "adjective", dictionaryMeaning: opts.meaning ?? `meaning of ${word}`, personalMeaning: null, examples: [] },
			],
		},
	});
}

describe("buildSession with synonyms & antonyms", () => {
	beforeEach(async () => {
		db.reset();
		ensureWordRelations.mockReset().mockResolvedValue(new Map());
		await addWord("benevolent", { synonyms: ["kind", "charitable"], antonyms: ["malevolent"] });
		await addWord("laconic", { synonyms: ["terse", "concise"], antonyms: ["verbose"] });
		await addWord("ephemeral", { synonyms: ["fleeting", "transient"], antonyms: ["permanent"] });
		await addWord("ubiquitous", { synonyms: ["omnipresent"] });
		// A word saved before relations existed — must keep working
		await addWord("pragmatic");
	});

	it("relations mode asks only synonym/antonym questions about words that have relations", async () => {
		const items = await buildSession("u1", "relations", 10);
		expect(items.map((i) => i.word).sort()).toEqual(["benevolent", "ephemeral", "laconic", "ubiquitous"]);
		for (const item of items) {
			expect(["synonym-mcq", "antonym-mcq"]).toContain(item.activity);
			expect(item.options).toContain(item.answer);
			const list = item.activity === "synonym-mcq" ? item.synonyms : item.antonyms;
			expect(list).toContain(item.answer);
		}
	});

	it("relations mode tries to enrich older words first", async () => {
		await buildSession("u1", "relations", 10);
		const legacyId = db.word.rows.find((r) => r.word === "pragmatic")!.id;
		expect(ensureWordRelations).toHaveBeenCalledWith("u1", [legacyId], expect.any(Object));
	});

	it("relations mode returns nothing when no word has relations yet", async () => {
		db.reset();
		await addWord("pragmatic");
		expect(await buildSession("u1", "relations", 10)).toEqual([]);
	});

	it("smart mode mixes relation questions in and still handles legacy words", async () => {
		const spy = vi.spyOn(Math, "random").mockReturnValue(0.1); // always under RELATION_CHANCE
		const items = await buildSession("u1", "smart", 10);
		spy.mockRestore();
		const legacy = items.find((i) => i.word === "pragmatic")!;
		expect(legacy).toBeDefined();
		expect(["flashcard", "meaning-mcq", "word-mcq", "fill-blank"]).toContain(legacy.activity);
		expect(legacy.synonyms).toBeUndefined();
		expect(items.some((i) => i.activity === "synonym-mcq" || i.activity === "antonym-mcq")).toBe(true);
	});

	it("flashcards mode is unchanged", async () => {
		const items = await buildSession("u1", "flashcards", 10);
		expect(items.every((i) => i.activity === "flashcard")).toBe(true);
	});
});
