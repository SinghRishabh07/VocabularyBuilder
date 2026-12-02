import { beforeEach, describe, expect, it } from "vitest";
import { fakeFetch, jsonResponse } from "../../../test/fakeDb";
import { _clearDictionaryCache } from "$lib/server/dictionary";
import { _clearIdiomSearchCache, findIdiom, isSameIdiom, phraseKeyWords } from "./search";

beforeEach(() => {
	_clearDictionaryCache();
	_clearIdiomSearchCache();
});

describe("idiom matching", () => {
	it("extracts lemmatized key words, ignoring filler words", () => {
		expect(phraseKeyWords("Pulling my leg!")).toEqual(phraseKeyWords("pull someone's leg"));
		expect(phraseKeyWords("the ball is in your court")).toEqual(phraseKeyWords("ball court"));
	});

	it("accepts the same idiom in another form", () => {
		expect(isSameIdiom("pulling my leg", "pull someone's leg")).toBe(true);
		expect(isSameIdiom("spilled the beans", "spill the beans")).toBe(true);
		expect(isSameIdiom("it's a piece of cake", "piece of cake")).toBe(true);
		expect(isSameIdiom("barking up wrong tree", "barking up the wrong tree")).toBe(true);
		expect(isSameIdiom("the ball is in my court", "the ball is in someone's court")).toBe(true);
	});

	it("rejects related-but-different pages and single words", () => {
		expect(isSameIdiom("the ball is in my court", "ball")).toBe(false);
		expect(isSameIdiom("the ball is in my court", "court")).toBe(false);
		expect(isSameIdiom("pulling my leg", "pull the other one, it's got bells on")).toBe(false);
		expect(isSameIdiom("break the ice", "ice up")).toBe(false);
		expect(isSameIdiom("break the ice", "break the bank")).toBe(false);
	});
});

describe("findIdiom", () => {
	const legEntry = () =>
		jsonResponse({
			en: [{ partOfSpeech: "Verb", language: "English", definitions: [{ definition: "(idiomatic) To tease someone." }] }],
		});

	it("finds the dictionary form of an idiom typed differently", async () => {
		const fetchFn = fakeFetch([
			["list=search", () => jsonResponse({ query: { search: [{ title: "leg" }, { title: "pull someone's leg" }] } })],
			["dictionaryapi.dev", () => jsonResponse({}, 404)],
			["datamuse", () => jsonResponse([])],
			["page/definition/pull_someone's_leg", legEntry],
			["page/definition/pull_someone", legEntry],
		]);
		const r = await findIdiom("pulling my leg", fetchFn);
		expect(r?.phrase).toBe("pull someone's leg");
		expect(r?.entries[0]?.word).toBe("pull someone's leg");
		expect(r?.entries[0]?.meanings[0]?.definitions[0]?.definition).toContain("tease");
	});

	it("uses the base idiom when the match is an inflected entry", async () => {
		const fetchFn = fakeFetch([
			["list=search", () => jsonResponse({ query: { search: [{ title: "spilled the beans" }] } })],
			[
				"dictionaryapi.dev/api/v2/entries/en/spilled%20the%20beans",
				() => jsonResponse([{ word: "spilled the beans", meanings: [{ partOfSpeech: "verb", definitions: [{ definition: "simple past of spill the beans" }] }] }]),
			],
			[
				"dictionaryapi.dev/api/v2/entries/en/spill%20the%20beans",
				() => jsonResponse([{ word: "spill the beans", meanings: [{ partOfSpeech: "verb", definitions: [{ definition: "To reveal a secret." }] }] }]),
			],
		]);
		const r = await findIdiom("spilled the beans", fetchFn);
		expect(r?.phrase).toBe("spill the beans");
		expect(r?.entries[0]?.baseForm).toBeUndefined();
		expect(r?.entries[0]?.meanings[0]?.definitions[0]?.definition).toBe("To reveal a secret.");
	});

	it("returns null when no search result is the same idiom", async () => {
		const fetchFn = fakeFetch([["list=search", () => jsonResponse({ query: { search: [{ title: "ball" }, { title: "court" }] } })]]);
		expect(await findIdiom("the ball is in my court", fetchFn)).toBeNull();
		expect(fetchFn.calls).toHaveLength(1); // no dictionary lookups for rejected titles
	});

	it("returns null for single words and when the search API is down", async () => {
		expect(await findIdiom("serendipity", fakeFetch([]))).toBeNull();
		expect(await findIdiom("break the ice", fakeFetch([["list=search", () => jsonResponse({}, 429)]]))).toBeNull();
	});
});
