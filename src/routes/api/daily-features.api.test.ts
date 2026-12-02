/**
 * Endpoint tests: auth, validation and upstream-failure handling for the
 * routes added or changed by the daily-content / synonyms features.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFetch, jsonResponse } from "../../test/fakeDb";

const { db, getDailyWord, getDailyArticle, getDailyIdioms } = await vi.hoisted(async () => {
	const { createFakeDb } = await import("../../test/fakeDb");
	return { db: createFakeDb(), getDailyWord: vi.fn(), getDailyArticle: vi.fn(), getDailyIdioms: vi.fn() };
});
vi.mock("$lib/prisma", () => ({ prisma: db }));
vi.mock("$lib/server/dailyWord", async (orig) => ({
	...(await orig<typeof import("$lib/server/dailyWord")>()),
	getDailyWord,
}));
vi.mock("$lib/server/idioms/daily", async (orig) => ({
	...(await orig<typeof import("$lib/server/idioms/daily")>()),
	getDailyIdioms,
}));
vi.mock("$lib/server/articles", async (orig) => ({
	...(await orig<typeof import("$lib/server/articles")>()),
	getDailyArticle,
}));

const dailyWordRoute = await import("./daily/word/+server");
const dailyArticleRoute = await import("./daily/article/+server");
const lookupRoute = await import("./lookup/+server");
const searchRoute = await import("./search/+server");
const wordsRoute = await import("./words/+server");
const wordRoute = await import("./words/[id]/+server");
const relationsRoute = await import("./words/[id]/relations/+server");
const bulkRoute = await import("./lookup/bulk/+server");
const idiomsRoute = await import("./daily/idioms/+server");
const { DailyIdiomsUnavailableError } = await import("$lib/server/idioms/daily");
const { _clearDictionaryCache } = await import("$lib/server/dictionary");
const { _clearIdiomSearchCache } = await import("$lib/server/idioms/search");
const { DailyWordUnavailableError } = await import("$lib/server/dailyWord");
const { ArticleUnavailableError } = await import("$lib/server/articles");

const user = { id: "u1", email: "u@example.com", name: null, image: null, createdAt: "" };

function event(opts: { url?: string; body?: unknown; params?: Record<string, string>; fetch?: typeof fetch; anon?: boolean }): any {
	return {
		locals: { user: opts.anon ? null : user },
		url: new URL(opts.url ?? "http://localhost/"),
		params: opts.params ?? {},
		fetch: opts.fetch ?? fakeFetch([]),
		request: new Request("http://localhost/", {
			method: opts.body === undefined ? "GET" : "POST",
			body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
		}),
	};
}

beforeEach(() => {
	db.reset();
	getDailyWord.mockReset();
	getDailyArticle.mockReset();
});

describe("GET /api/daily/word", () => {
	it("requires login", async () => {
		expect((await dailyWordRoute.GET(event({ anon: true }))).status).toBe(401);
	});

	it("returns today's word, uncached", async () => {
		getDailyWord.mockResolvedValue({ word: "laconic", date: "2026-11-30" });
		const res = await dailyWordRoute.GET(event({}));
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toContain("no-store");
		expect(await res.json()).toMatchObject({ word: "laconic" });
	});

	it("maps 'no word available' to 503 with a readable message", async () => {
		getDailyWord.mockRejectedValue(new DailyWordUnavailableError("Couldn't reach the dictionary."));
		const res = await dailyWordRoute.GET(event({}));
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({ error: "Couldn't reach the dictionary." });
	});

	it("hides unexpected errors behind a generic 500", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		getDailyWord.mockRejectedValue(new Error("connection reset by db"));
		const res = await dailyWordRoute.GET(event({}));
		expect(res.status).toBe(500);
		expect((await res.json()).error).not.toContain("db");
	});
});

describe("GET /api/daily/article", () => {
	it("returns 503 when no source is reachable", async () => {
		getDailyArticle.mockRejectedValue(new ArticleUnavailableError("Couldn't reach any of our article sources."));
		const res = await dailyArticleRoute.GET(event({}));
		expect(res.status).toBe(503);
	});

	it("returns the article for the user", async () => {
		getDailyArticle.mockResolvedValue({ title: "T", words: [] });
		const res = await dailyArticleRoute.GET(event({}));
		expect(res.status).toBe(200);
		expect(getDailyArticle).toHaveBeenCalledWith("u1", expect.any(Object));
	});
});

describe("GET /api/lookup", () => {
	const dict = (body: unknown, status = 200) => () => jsonResponse(body, status);

	it("returns meanings, examples, synonyms and antonyms before saving", async () => {
		const fetchFn = fakeFetch([
			[
				"dictionaryapi.dev/api/v2/entries/en/serendipitous",
				dict([
					{
						word: "serendipitous",
						meanings: [
							{
								partOfSpeech: "adjective",
								synonyms: ["fortuitous"],
								antonyms: [],
								definitions: [{ definition: "occurring by happy chance", example: "a serendipitous meeting" }],
							},
						],
					},
				]),
			],
			["rel_syn=serendipitous", dict([{ word: "lucky" }, { word: "chance" }])],
			["rel_ant=serendipitous", dict([{ word: "unlucky" }])],
		]);
		const res = await lookupRoute.GET(event({ url: "http://localhost/api/lookup?word=Serendipitous", fetch: fetchFn }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data).toEqual({
			word: "serendipitous",
			allMeanings: [{ pos: "adjective", definitions: ["occurring by happy chance"], examples: ["a serendipitous meeting"] }],
			synonyms: ["fortuitous", "lucky", "chance"],
			antonyms: ["unlucky"],
			source: "dictionaryapi",
			kind: "word",
		});
	});

	it("still returns the definition when the synonym service is down", async () => {
		const fetchFn = fakeFetch([
			[
				"dictionaryapi.dev/api/v2/entries/en/quixoticx",
				dict([{ word: "quixoticx", meanings: [{ partOfSpeech: "adjective", definitions: [{ definition: "idealistic" }] }] }]),
			],
		]);
		const res = await lookupRoute.GET(event({ url: "http://localhost/api/lookup?word=quixoticx", fetch: fetchFn }));
		expect(res.status).toBe(200);
		expect((await res.json()).data).toMatchObject({ synonyms: [], antonyms: [] });
	});

	it("404s for unknown words and 502s when the dictionary is down", async () => {
		const notFound = fakeFetch([["dictionaryapi.dev", dict({ title: "No Definitions Found" }, 404)]]);
		expect((await lookupRoute.GET(event({ url: "http://localhost/api/lookup?word=asdfgh", fetch: notFound }))).status).toBe(404);

		vi.spyOn(console, "error").mockImplementation(() => {});
		const down = fakeFetch([]);
		const res = await lookupRoute.GET(event({ url: "http://localhost/api/lookup?word=downword", fetch: down }));
		expect(res.status).toBe(502);
		expect((await res.json()).status).toBe("failed");
	});

	it("rejects invalid input", async () => {
		expect((await lookupRoute.GET(event({ url: "http://localhost/api/lookup?word=foo%40bar" }))).status).toBe(400);
		expect((await lookupRoute.GET(event({ url: "http://localhost/api/lookup?word=123" }))).status).toBe(400);
		expect((await lookupRoute.GET(event({ url: "http://localhost/api/lookup" }))).status).toBe(400);
	});
});

describe("saving and reading relations", () => {
	it("POST /api/words stores synonyms/antonyms and GET /api/search returns them", async () => {
		const res = await wordsRoute.POST(
			event({
				body: {
					word: "candid",
					meanings: [{ pos: "adjective", definitions: ["frank"], examples: ["a candid reply"] }],
					synonyms: ["frank", "open"],
					antonyms: ["guarded"],
				},
			}),
		);
		expect(res.status).toBe(200);
		const search = await searchRoute.GET(event({ url: "http://localhost/api/search?word=candid" }));
		const body = await search.json();
		expect(body.data).toMatchObject({
			word: "candid",
			synonyms: ["frank", "open"],
			antonyms: ["guarded"],
			allMeanings: [{ pos: "adjective", definitions: ["frank"], examples: ["a candid reply"] }],
		});
	});

	it("GET /api/search works for legacy words without relations", async () => {
		await db.word.create({
			data: { userId: "u1", word: "old", meanings: [{ type: "adjective", dictionaryMeaning: "not new", examples: [] }] },
		});
		const body = await (await searchRoute.GET(event({ url: "http://localhost/api/search?word=old" }))).json();
		expect(body.data).toMatchObject({ word: "old", synonyms: [], antonyms: [] });
	});

	it("PATCH /api/words/[id] can edit synonyms/antonyms (sanitized)", async () => {
		const w = await db.word.create({ data: { userId: "u1", word: "terse", meanings: [] } });
		const res = await wordRoute.PATCH(
			event({ params: { id: w.id }, body: { synonyms: ["Brief", "terse", "brief"], antonyms: ["wordy"] } }),
		);
		expect(res.status).toBe(200);
		expect(db.word.rows[0]).toMatchObject({ synonyms: ["brief"], antonyms: ["wordy"] });
		expect(db.word.rows[0]!.relationsFetchedAt).toBeInstanceOf(Date);
	});

	it("PATCH still rejects empty updates", async () => {
		const w = await db.word.create({ data: { userId: "u1", word: "terse", meanings: [] } });
		expect((await wordRoute.PATCH(event({ params: { id: w.id }, body: {} }))).status).toBe(400);
	});

	it("POST /api/words/[id]/relations enriches a legacy word", async () => {
		const w = await db.word.create({ data: { userId: "u1", word: "lucidx", meanings: [] } });
		const fetchFn = fakeFetch([
			["dictionaryapi.dev", () => jsonResponse([{ word: "lucidx", meanings: [{ partOfSpeech: "adjective", definitions: [{ definition: "clear" }] }] }])],
			["rel_syn=lucidx", () => jsonResponse([{ word: "clear" }])],
			["rel_ant=lucidx", () => jsonResponse([{ word: "obscure" }])],
		]);
		const res = await relationsRoute.POST(event({ params: { id: w.id }, body: {}, fetch: fetchFn }));
		expect(await res.json()).toEqual({ id: w.id, synonyms: ["clear"], antonyms: ["obscure"], relationsFetched: true });
	});

	it("POST /api/words/[id]/relations 404s for another user's word", async () => {
		const w = await db.word.create({ data: { userId: "someone-else", word: "x", meanings: [] } });
		expect((await relationsRoute.POST(event({ params: { id: w.id }, body: {} }))).status).toBe(404);
	});
});

describe("POST /api/lookup/bulk", () => {
	it("requires login", async () => {
		expect((await bulkRoute.POST(event({ anon: true, body: { words: ["a"] } }))).status).toBe(401);
	});

	it("validates the payload and chunk size", async () => {
		expect((await bulkRoute.POST(event({ body: { words: "ubiquitous" } }))).status).toBe(400);
		expect((await bulkRoute.POST(event({ body: { words: [1, 2] } }))).status).toBe(400);
		const tooMany = Array.from({ length: 21 }, (_, i) => `word${String.fromCharCode(97 + i)}`);
		expect((await bulkRoute.POST(event({ body: { words: tooMany } }))).status).toBe(400);
	});

	it("normalizes and de-duplicates server-side, reporting invalid tokens", async () => {
		const fetchFn = fakeFetch([
			[/api\.datamuse\.com/, () => jsonResponse([])],
			[
				"entries/en/apibulkword",
				() => jsonResponse([{ word: "apibulkword", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "a thing" }] }] }]),
			],
			["dictionaryapi.dev", () => jsonResponse({}, 404)],
		]);
		const res = await bulkRoute.POST(
			event({ body: { words: ["ApiBulkWord", " apibulkword ", "apibulkmisspelt", "b4d"] }, fetch: fetchFn }),
		);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.results.map((r: { word: string }) => r.word)).toEqual(["apibulkword"]);
		expect(body.notFound).toEqual(["apibulkmisspelt"]);
		expect(body.invalid).toEqual(["b4d"]);
		expect(fetchFn.calls.filter((c) => c.includes("entries/en/apibulkword"))).toHaveLength(1);
	});

	it("returns an empty result (not an error) when nothing valid was sent", async () => {
		const body = await (await bulkRoute.POST(event({ body: { words: ["123", "!!"] } }))).json();
		expect(body).toEqual({ results: [], notFound: [], failed: [], invalid: [] });
	});
});

describe("idioms in Lookup (GET /api/lookup)", () => {
	beforeEach(() => {
		_clearDictionaryCache();
		_clearIdiomSearchCache();
		vi.spyOn(console, "warn").mockImplementation(() => {});
	});
	const wkEntry = (definition: string, pos = "Verb") => () =>
		jsonResponse({ en: [{ partOfSpeech: pos, language: "English", definitions: [{ definition }] }] });

	it("looks up an idiom typed exactly, with punctuation", async () => {
		const fetchFn = fakeFetch([
			["dictionaryapi.dev", () => jsonResponse({}, 404)],
			["datamuse", () => jsonResponse([])],
			["page/definition/no_pain%2C_no_gain", wkEntry("One must endure discomfort to make progress.", "Proverb")],
		]);
		const res = await lookupRoute.GET(event({ url: "http://localhost/api/lookup?word=No%20pain%2C%20no%20gain!", fetch: fetchFn }));
		expect(res.status).toBe(200);
		expect((await res.json()).data).toMatchObject({
			word: "no pain, no gain",
			kind: "idiom",
			allMeanings: [{ pos: "proverb", definitions: ["One must endure discomfort to make progress."] }],
		});
	});

	it("finds the dictionary form of an idiom typed another way", async () => {
		const fetchFn = fakeFetch([
			["list=search", () => jsonResponse({ query: { search: [{ title: "leg" }, { title: "pull someone's leg" }] } })],
			["dictionaryapi.dev/api/v2/entries/en/pull%20someone's%20leg", () =>
				jsonResponse([{ word: "pull someone's leg", meanings: [{ partOfSpeech: "verb", definitions: [{ definition: "To tease someone." }] }] }])],
			["dictionaryapi.dev", () => jsonResponse({}, 404)],
			["datamuse", () => jsonResponse([])],
			["wiktionary.org/api", () => jsonResponse({}, 404)],
		]);
		const res = await lookupRoute.GET(event({ url: "http://localhost/api/lookup?word=pulling%20my%20leg", fetch: fetchFn }));
		expect(res.status).toBe(200);
		expect((await res.json()).data).toMatchObject({
			word: "pull someone's leg",
			searchedAs: "pulling my leg",
			kind: "idiom",
		});
	});

	it("explains when a phrase isn't found anywhere", async () => {
		const fetchFn = fakeFetch([
			["list=search", () => jsonResponse({ query: { search: [] } })],
			["dictionaryapi.dev", () => jsonResponse({}, 404)],
			["datamuse", () => jsonResponse([])],
			["wiktionary.org/api", () => jsonResponse({}, 404)],
		]);
		const res = await lookupRoute.GET(event({ url: "http://localhost/api/lookup?word=purple%20monkey%20dishwasher", fetch: fetchFn }));
		expect(res.status).toBe(404);
		expect((await res.json()).message).toContain("phrase or idiom");
	});
});

describe("GET /api/daily/idioms", () => {
	beforeEach(() => getDailyIdioms.mockReset());

	it("requires login", async () => {
		expect((await idiomsRoute.GET(event({ anon: true }))).status).toBe(401);
	});

	it("returns today's idioms", async () => {
		getDailyIdioms.mockResolvedValue({ date: "2026-12-02", idioms: [{ phrase: "break the ice" }] });
		const res = await idiomsRoute.GET(event({}));
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toContain("no-store");
		expect(getDailyIdioms).toHaveBeenCalledWith("u1", expect.any(Object));
	});

	it("maps 'nothing available' to 503 and hides unexpected errors", async () => {
		getDailyIdioms.mockRejectedValueOnce(new DailyIdiomsUnavailableError("Check back tomorrow!"));
		const res = await idiomsRoute.GET(event({}));
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({ error: "Check back tomorrow!" });

		vi.spyOn(console, "error").mockImplementation(() => {});
		getDailyIdioms.mockRejectedValueOnce(new Error("db exploded"));
		const res2 = await idiomsRoute.GET(event({}));
		expect(res2.status).toBe(500);
		expect((await res2.json()).error).not.toContain("db");
	});
});

