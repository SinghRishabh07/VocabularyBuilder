import { describe, expect, it } from "vitest";
import { fakeFetch, jsonResponse } from "../../test/fakeDb";
import {
	datamuseSource,
	dedupeEntries,
	dictionaryApiSource,
	isUsableDefinition,
	misspellingTarget,
	pointerTarget,
	wiktionarySource,
} from "./dictionarySources";

describe("definition classification", () => {
	it("detects misspellings and nonstandard spellings", () => {
		expect(misspellingTarget("Misspelling of receive.")).toBe("receive");
		expect(misspellingTarget("Common misspelling of separate.")).toBe("separate");
		expect(misspellingTarget("Obsolete spelling of beautiful.")).toBe("beautiful");
		expect(misspellingTarget("(US) To dawdle; to be lazy.")).toBeNull();
	});

	it("detects inflection and spelling-variant pointers (but not misspellings)", () => {
		expect(pointerTarget("plural of goose")).toBe("goose");
		expect(pointerTarget("simple past and past participle of ameliorate")).toBe("ameliorate");
		expect(pointerTarget("present participle and gerund of exacerbate")).toBe("exacerbate");
		expect(pointerTarget("third-person singular simple present indicative of ameliorate")).toBe("ameliorate");
		expect(pointerTarget("comparative degree of good and well")).toBe("good");
		expect(pointerTarget("Commonwealth and Ireland standard spelling of color.")).toBe("color");
		expect(pointerTarget("UK, New Zealand, and India standard spelling of program.")).toBe("program");
		expect(pointerTarget("Alternative form of catawampus")).toBe("catawampus");
		expect(pointerTarget("Misspelling of receive.")).toBeNull();
		// Idioms point at whole idioms
		expect(pointerTarget("simple past and past participle of spill the beans", { phrase: true })).toBe("spill the beans");
		expect(pointerTarget("simple past and past participle of spill the beans")).toBe("spill");
		expect(pointerTarget("The past of a nation shapes its future.")).toBeNull();
	});

	it("rejects wiki markup that leaks into some sources", () => {
		expect(isUsableDefinition("thumb |upright=1.35 |Google Trends topic searches")).toBe(false);
		expect(isUsableDefinition("{{lb|en|obsolete}}")).toBe(false);
		expect(isUsableDefinition("Excessive pride.")).toBe(true);
	});

	it("tidies spacing left behind by stripped links", async () => {
		const r = await wiktionarySource(
			"piece of cake",
			fakeFetch([["wiktionary.org", () => jsonResponse({ en: [{ partOfSpeech: "Noun", language: "English", definitions: [{ definition: 'A <a href="/wiki/job">job</a> , task ( easy ) .' }] }] })]]),
		);
		expect(r.status === "found" && r.entries[0]!.meanings[0]!.definitions[0]!.definition).toBe("A job, task (easy).");
	});

	it("dedupes definitions per part of speech, ignoring case and punctuation", () => {
		const out = dedupeEntries([
			{ word: "x", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "A thing." }, { definition: "a thing" }] }] },
			{ word: "x", meanings: [{ partOfSpeech: "verb", definitions: [{ definition: "a thing" }] }] },
		]);
		expect(out[0]!.meanings[0]!.definitions).toHaveLength(1);
		expect(out[1]!.meanings[0]!.definitions).toHaveLength(1); // same text, different POS → kept
	});
});

describe("datamuseSource", () => {
	const dm = (body: unknown) => fakeFetch([["api.datamuse.com", () => jsonResponse(body)]]);

	it("parses WordNet/Wiktionary glosses by part of speech", async () => {
		const r = await datamuseSource(
			"limerence",
			dm([{ word: "limerence", defs: ["n\tAn involuntary romantic infatuation with another person. ", "n\tAn involuntary romantic infatuation with another person."] }]),
		);
		expect(r).toEqual({
			status: "found",
			entries: [
				{
					word: "limerence",
					source: "datamuse",
					meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "An involuntary romantic infatuation with another person." }] }],
				},
			],
		});
	});

	it("drops encyclopedic senses and markup", async () => {
		const r = await datamuseSource(
			"vicissitudes",
			dm([{ word: "vicissitudes", defs: ["N\tan album by pianist Barry Harris", "n\tA change in circumstances.", "n\tthumb |upright=1.35 |x"] }]),
		);
		expect(r.status === "found" && r.entries[0]!.meanings).toEqual([
			{ partOfSpeech: "noun", definitions: [{ definition: "A change in circumstances." }] },
		]);
	});

	it("reports the lemma for inflected forms", async () => {
		const r = await datamuseSource(
			"lollygagging",
			dm([{ word: "lollygagging", defHeadword: "lollygag", defs: ["v\t(US) To dawdle; to be lazy or idle."] }]),
		);
		expect(r.status === "found" && r.entries[0]!.baseForm).toBe("lollygag");
	});

	it("treats a labelled misspelling as not found, with a suggestion", async () => {
		const r = await datamuseSource(
			"recieve",
			dm([{ word: "recieve", defs: ["v\tMisspelling of receive. [(transitive) To be given something"] }]),
		);
		expect(r).toEqual({ status: "notFound", misspellingOf: "receive" });
	});

	it("only accepts an exact word match", async () => {
		expect(await datamuseSource("qwzxv", dm([{ word: "qwerty", defs: ["n\tA keyboard layout."] }]))).toEqual({ status: "notFound" });
		expect(await datamuseSource("qwzxv", dm([]))).toEqual({ status: "notFound" });
	});

	it("reports errors as errors", async () => {
		expect((await datamuseSource("x", fakeFetch([]))).status).toBe("error");
		expect((await datamuseSource("x", fakeFetch([["datamuse", () => jsonResponse({}, 500)]]))).status).toBe("error");
	});
});

describe("wiktionarySource", () => {
	const wk = (body: unknown, status = 200) => fakeFetch([["wiktionary.org", () => jsonResponse(body, status)]]);

	it("parses English sections, strips HTML and leaked CSS, keeps examples", async () => {
		const r = await wiktionarySource(
			"sonder",
			wk({
				en: [
					{
						partOfSpeech: "Noun",
						language: "English",
						definitions: [
							{
								definition:
									'<span class="usage-label-sense"></span> The profound feeling of realizing that <a href="/wiki/everyone">everyone</a> has a complex life. <style data-mw-deduplicate="x">.mw-parser-output .defdate{font-size:smaller}</style>',
								parsedExamples: [{ example: "A wave of <b>sonder</b> hit her." }],
							},
						],
					},
				],
				fr: [{ partOfSpeech: "Verb", language: "French", definitions: [{ definition: "to probe" }] }],
			}),
		);
		expect(r).toEqual({
			status: "found",
			entries: [
				{
					word: "sonder",
					source: "wiktionary",
					meanings: [
						{
							partOfSpeech: "noun",
							definitions: [
								{
									definition: "The profound feeling of realizing that everyone has a complex life.",
									example: "A wave of sonder hit her.",
								},
							],
						},
					],
				},
			],
		});
	});

	it("rejects misspelling entries and non-English pages", async () => {
		expect(
			await wiktionarySource("seperate", wk({ en: [{ partOfSpeech: "Verb", language: "English", definitions: [{ definition: "Misspelling of <i>separate</i>." }] }] })),
		).toEqual({ status: "notFound", misspellingOf: "separate" });
		expect(await wiktionarySource("komorebi", wk({ ja: [{ partOfSpeech: "Noun", definitions: [{ definition: "sunlight" }] }] }))).toEqual({
			status: "notFound",
		});
	});

	it("maps 404 to not found and 429 to an error (rate limits are not 'not a word')", async () => {
		expect(await wiktionarySource("qwzxv", wk({}, 404))).toEqual({ status: "notFound" });
		expect((await wiktionarySource("busy", wk({}, 429))).status).toBe("error");
	});
});

describe("dictionaryApiSource", () => {
	it("tags entries with their source and drops empty senses", async () => {
		const r = await dictionaryApiSource(
			"lucid",
			fakeFetch([
				[
					"dictionaryapi.dev",
					() =>
						jsonResponse([
							{ word: "lucid", meanings: [{ partOfSpeech: "adjective", definitions: [{ definition: "Clear." }, { definition: "" }] }] },
						]),
				],
			]),
		);
		expect(r).toEqual({
			status: "found",
			entries: [{ word: "lucid", source: "dictionaryapi", meanings: [{ partOfSpeech: "adjective", definitions: [{ definition: "Clear." }] }] }],
		});
	});

	it("maps network failures and 5xx to errors, 404 to not found", async () => {
		expect((await dictionaryApiSource("x", fakeFetch([]))).status).toBe("error");
		expect((await dictionaryApiSource("x", fakeFetch([["dictionaryapi", () => jsonResponse({}, 500)]]))).status).toBe("error");
		expect(await dictionaryApiSource("x", fakeFetch([["dictionaryapi", () => jsonResponse({}, 404)]]))).toEqual({ status: "notFound" });
	});
});
