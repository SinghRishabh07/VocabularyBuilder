import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFetch, jsonResponse } from "../../test/fakeDb";
import {
	_clearDictionaryCache,
	DictionaryUnavailableError,
	entriesToSearchResult,
	lookupWord,
	lookupWordDetailed,
	normalizeLookupKey,
} from "./dictionary";

afterEach(() => vi.useRealTimers());

describe("lookupWord (legacy behaviour still holds)", () => {
	const meaning = [{ partOfSpeech: "noun", definitions: [{ definition: "a test word" }] }];

	it("retries the primary dictionary after a rate-limit response", async () => {
		vi.useFakeTimers();
		let n = 0;
		const fetchFn = fakeFetch([
			[
				"entries/en/retryword",
				() => (++n === 1 ? new Response("slow down", { status: 429 }) : jsonResponse([{ word: "retryword", meanings: meaning }])),
			],
		]);
		const p = lookupWord("retryword", fetchFn);
		await vi.runAllTimersAsync();
		expect((await p)?.[0]).toMatchObject({ word: "retryword", source: "dictionaryapi" });
		expect(fetchFn.calls).toHaveLength(2);
	});

	it("throws DictionaryUnavailableError (never 'not found') when every source fails", async () => {
		vi.useFakeTimers();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const fetchFn = fakeFetch([[/./, () => new Response("", { status: 429 })]]);
		const p = lookupWord("busyword", fetchFn);
		const assertion = expect(p).rejects.toBeInstanceOf(DictionaryUnavailableError);
		await vi.runAllTimersAsync();
		await assertion;
	});

	it("returns null (and caches) when every source says the word doesn't exist", async () => {
		const fetchFn = fakeFetch([
			["entries/en/nosuchword", () => jsonResponse({}, 404)],
			["datamuse", () => jsonResponse([])],
			["wiktionary", () => jsonResponse({}, 404)],
		]);
		expect(await lookupWord("nosuchword", fetchFn)).toBeNull();
		expect(await lookupWord("nosuchword", fetchFn)).toBeNull();
		expect(fetchFn.calls).toHaveLength(3); // one call per source, then cached
	});
});

describe("entriesToSearchResult", () => {
	it("keeps two definitions and one example per part of speech", () => {
		expect(
			entriesToSearchResult([
				{
					word: "lucid",
					meanings: [
						{
							partOfSpeech: "adjective",
							definitions: [
								{ definition: "clear", example: "a lucid explanation" },
								{ definition: "sane" },
								{ definition: "bright", example: "lucid stars" },
							],
						},
					],
				},
			]),
		).toEqual({
			word: "lucid",
			allMeanings: [{ pos: "adjective", definitions: ["clear", "sane"], examples: ["a lucid explanation"] }],
		});
	});
});

describe("multi-source lookup", () => {
	const DICT = "dictionaryapi.dev";
	const DM = "api.datamuse.com";
	const WK = "wiktionary.org";
	const def = (definition: string, partOfSpeech = "noun") => [{ partOfSpeech, definitions: [{ definition }] }];
	const dictHit = (word: string, d: string) => () => jsonResponse([{ word, meanings: def(d) }]);
	const dmHit = (word: string, defs: string[], extra = {}) => () => jsonResponse([{ word, defs, ...extra }]);
	const wkHit = (d: string, pos = "Noun") => () =>
		jsonResponse({ en: [{ partOfSpeech: pos, language: "English", definitions: [{ definition: d }] }] });
	const notFound = () => jsonResponse({}, 404);

	beforeEach(() => {
		_clearDictionaryCache();
		vi.spyOn(console, "warn").mockImplementation(() => {});
	});

	it("uses the primary dictionary when it knows the word (no extra calls)", async () => {
		const fetchFn = fakeFetch([[DICT, dictHit("lucid", "Clear.")]]);
		expect((await lookupWord("lucid", fetchFn))?.[0]?.source).toBe("dictionaryapi");
		expect(fetchFn.calls).toHaveLength(1);
	});

	it("falls back to Datamuse for words the primary dictionary lacks", async () => {
		const fetchFn = fakeFetch([
			[DICT, notFound],
			[DM, dmHit("apophenia", ["n\tThe perception of connections between unrelated things."])],
		]);
		const entries = await lookupWord("apophenia", fetchFn);
		expect(entries?.[0]).toMatchObject({ word: "apophenia", source: "datamuse" });
		expect(fetchFn.calls.some((c) => c.includes(WK))).toBe(false);
	});

	it("falls back to Wiktionary as a last resort", async () => {
		const fetchFn = fakeFetch([
			[DICT, notFound],
			[DM, () => jsonResponse([])],
			[WK, wkHit("The pensive nostalgia of used bookstores.")],
		]);
		expect((await lookupWord("vellichor", fetchFn))?.[0]?.source).toBe("wiktionary");
	});

	it("answers from a fallback when the primary dictionary is down or rate-limited", async () => {
		vi.useFakeTimers();
		const fetchFn = fakeFetch([
			[DICT, () => new Response("", { status: 429 })],
			[DM, dmHit("lucid", ["adj\tClear and easy to understand."])],
		]);
		const p = lookupWord("lucid", fetchFn);
		await vi.runAllTimersAsync();
		expect((await p)?.[0]?.source).toBe("datamuse");
	});

	it("rejects known misspellings with a suggestion, without asking further sources", async () => {
		const fetchFn = fakeFetch([
			[DICT, notFound],
			[DM, dmHit("recieve", ["v\tMisspelling of receive. [To be given"])],
		]);
		expect(await lookupWordDetailed("recieve", fetchFn)).toEqual({ entries: null, suggestion: "receive" });
		expect(fetchFn.calls.some((c) => c.includes(WK))).toBe(false);
	});

	it("resolves pointer-only entries to the base word but keeps the searched word", async () => {
		const fetchFn = fakeFetch([
			[`${DICT}/api/v2/entries/en/geese`, notFound],
			[`${DICT}/api/v2/entries/en/goose`, dictHit("goose", "A grazing waterfowl.")],
			[DM, () => jsonResponse([])],
			[WK, wkHit('<span class="form-of-definition">plural of <a href="/wiki/goose">goose</a></span>')],
		]);
		const entries = await lookupWord("geese", fetchFn);
		expect(entries?.[0]).toMatchObject({ word: "geese", baseForm: "goose" });
		expect(entries?.[0]?.meanings[0]?.definitions[0]?.definition).toBe("A grazing waterfowl.");
	});

	it("asks fallback sources about the base of irregular forms (avoids unrelated homographs)", async () => {
		const fetchFn = fakeFetch([
			[`${DICT}/api/v2/entries/en/mice`, () => new Response("", { status: 500 })],
			[`${DM}/words?sp=mouse`, dmHit("mouse", ["n\tA small rodent."])],
			[`${DM}/words?sp=mice`, dmHit("mice", ["v\t(Bermuda) To be distracted."])],
		]);
		const entries = await lookupWord("mice", fetchFn);
		expect(entries?.[0]).toMatchObject({ word: "mice", baseForm: "mouse" });
		expect(entries?.[0]?.meanings[0]?.definitions[0]?.definition).toBe("A small rodent.");
	});

	it("marks the base form of irregular words the primary dictionary answers", async () => {
		const fetchFn = fakeFetch([[DICT, dictHit("ran", "To run.")]]);
		expect((await lookupWord("ran", fetchFn))?.[0]).toMatchObject({ word: "ran", baseForm: "run" });
	});

	it("handles British/American spelling variants that only point to the other spelling", async () => {
		const fetchFn = fakeFetch([
			[`${DICT}/api/v2/entries/en/colourx`, notFound],
			[`${DICT}/api/v2/entries/en/colorx`, dictHit("colorx", "The spectral composition of light.")],
			[`${DM}/words?sp=colourx`, dmHit("colourx", ["n\tCommonwealth and Ireland standard spelling of colorx."])],
		]);
		const entries = await lookupWord("colourx", fetchFn);
		expect(entries?.[0]).toMatchObject({ word: "colourx", baseForm: "colorx" });
		expect(entries?.[0]?.meanings[0]?.definitions[0]?.definition).toBe("The spectral composition of light.");
	});

	it("does not cache 'not found' when some sources failed", async () => {
		const fetchFn = fakeFetch([
			[DICT, notFound],
			[DM, () => jsonResponse({}, 500)],
			[WK, notFound],
		]);
		expect(await lookupWord("flakyword", fetchFn)).toBeNull();
		await lookupWord("flakyword", fetchFn);
		expect(fetchFn.calls).toHaveLength(6); // asked again — the outage wasn't treated as proof
	});

	it("caches successes for a day and 'not found' for a shorter time", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
		const fetchFn = fakeFetch([
			[`${DICT}/api/v2/entries/en/cachedword`, dictHit("cachedword", "Kept.")],
			[DICT, notFound],
			[DM, () => jsonResponse([])],
			[WK, notFound],
		]);
		await lookupWord("cachedword", fetchFn);
		await lookupWord("missingword", fetchFn);
		const n = fetchFn.calls.length;

		vi.setSystemTime(new Date("2026-12-01T03:00:00Z")); // 3h later
		await lookupWord("cachedword", fetchFn);
		expect(fetchFn.calls.length).toBe(n); // still cached
		await lookupWord("missingword", fetchFn);
		expect(fetchFn.calls.length).toBe(n + 3); // negative entry expired → re-checked
	});

	it("shares one request between concurrent lookups of the same word", async () => {
		const fetchFn = fakeFetch([[DICT, dictHit("shared", "Used by several.")]]);
		await Promise.all([lookupWord("Shared", fetchFn), lookupWord("shared ", fetchFn), lookupWord("SHARED", fetchFn)]);
		expect(fetchFn.calls).toHaveLength(1);
	});

	it("quick mode (text analysis) skips the rate-limited last-resort source", async () => {
		const fetchFn = fakeFetch([
			[DICT, notFound],
			[DM, () => jsonResponse([])],
			[WK, wkHit("A rare word.")],
		]);
		expect(await lookupWord("quickword", fetchFn, { thorough: false })).toBeNull();
		expect(fetchFn.calls.some((c) => c.includes(WK))).toBe(false);
		// …and a quick "not found" isn't reused for an interactive lookup
		expect((await lookupWord("quickword", fetchFn))?.[0]?.source).toBe("wiktionary");
	});

	it("normalizes punctuation, case and apostrophes", () => {
		expect(normalizeLookupKey("  Don’t. ")).toBe("don't");
		expect(normalizeLookupKey("“Well–being”")).toBe("well-being");
		expect(normalizeLookupKey("ICE   Cream")).toBe("ice cream");
	});
});
