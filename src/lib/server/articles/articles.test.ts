import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalyzedWord } from "$lib/types";
import { fakeFetch, jsonResponse, textResponse } from "../../../test/fakeDb";
import { LONG_BODY, rssWith } from "./fixtures";

const { db, extractVocabulary } = await vi.hoisted(async () => {
	const { createFakeDb } = await import("../../../test/fakeDb");
	return { db: createFakeDb(), extractVocabulary: vi.fn() };
});
vi.mock("$lib/prisma", () => ({ prisma: db }));
vi.mock("$lib/server/analyzer", () => ({ extractVocabulary }));

const { getDailyArticle, ensureDailyArticle, toArticleView, scoreCandidates, ArticleUnavailableError, _resetArticleState } =
	await import("./index");
const { ARTICLE_SOURCES } = await import("./sources");

const NOW = new Date("2026-11-30T09:00:00Z");
const LATER = new Date("2026-11-30T21:00:00Z");
const TOMORROW = new Date("2026-12-01T09:00:00Z");

const word = (w: string, surface = w): AnalyzedWord => ({
	word: w,
	surface,
	pos: "adjective",
	meaning: `meaning of ${w}`,
	simple: null,
	example: null,
	sentence: `A sentence with ${surface}.`,
	occurrences: 1,
});

const AEON = ARTICLE_SOURCES.find((s) => s.id === "aeon")!.feedUrl;
const QUANTA = ARTICLE_SOURCES.find((s) => s.id === "quanta")!.feedUrl;

function feeds(extra: Record<string, string> = {}) {
	const aeon = rssWith([
		{
			title: "The ubiquitous ambiguity of memory",
			url: "https://aeon.co/essays/memory",
			date: "Sun, 29 Nov 2026 10:00:00 GMT",
			description: "Our recollections are malleable, idiosyncratic and surprisingly ephemeral.",
			content: LONG_BODY,
		},
		{
			title: "Grasshopper jumps in slow motion",
			url: "https://aeon.co/videos/grasshoppers",
			date: "Sun, 29 Nov 2026 11:00:00 GMT",
			description: "Slowed down and zoomed in, the dazzling legwork of grasshoppers is remarkable.",
		},
	]);
	const quanta = rssWith([
		{
			title: "Mathematicians corroborate a conjecture",
			url: "https://www.quantamagazine.org/conjecture-20261128/",
			date: "Sat, 28 Nov 2026 10:00:00 GMT",
			description: "A long-standing conjecture about prime numbers has finally been substantiated by a proof.",
			content: LONG_BODY,
		},
	]);
	return fakeFetch([
		...Object.entries(extra).map(([k, v]) => [k, () => textResponse(v)] as [string, () => Response]),
		[AEON, () => textResponse(aeon)],
		[QUANTA, () => textResponse(quanta)],
		// every other feed is "down"
	]);
}

beforeEach(() => {
	db.reset();
	_resetArticleState();
	extractVocabulary.mockReset().mockResolvedValue({
		engine: "dictionary",
		words: [word("ubiquitous"), word("ephemeral"), word("corroborate", "corroborated"), word("malleable")],
		skippedSaved: [],
	});
});

describe("Daily Article — selection and persistence", () => {
	it("picks a fresh article, stores it with its vocabulary, and tolerates failing feeds", async () => {
		const a = await getDailyArticle("u1", { now: NOW, fetchFn: feeds() });
		expect(["https://aeon.co/essays/memory", "https://www.quantamagazine.org/conjecture-20261128/"]).toContain(a.url);
		expect(a).toMatchObject({ date: "2026-11-30", engine: "dictionary" });
		expect(a.words.map((w) => w.word)).toEqual(["ubiquitous", "ephemeral", "corroborate", "malleable"]);
		expect(a.readingMinutes).toBeGreaterThan(0);
		expect(db.dailyArticle.rows).toHaveLength(1);
		// Vocabulary was extracted from the full body, not just the summary
		expect(extractVocabulary.mock.calls[0]![0]).toContain("Paragraph 1:");
	});

	it("never picks videos/podcasts", async () => {
		const ranked = scoreCandidates(
			[
				{
					item: {
						title: "Video",
						url: "https://aeon.co/videos/x",
						publishedAt: NOW,
						description: "A perfectly long description of a video that would otherwise qualify.",
						content: null,
						imageUrl: null,
						categories: [],
					},
					source: ARTICLE_SOURCES[0]!,
				},
			],
			{ usedUrls: new Set(), recentTopics: [], now: NOW, seed: "s" },
		);
		expect(ranked).toEqual([]);
	});

	it("keeps the same article all day and doesn't refetch", async () => {
		const first = await getDailyArticle("u1", { now: NOW, fetchFn: feeds() });
		const fetchFn = feeds();
		const again = await getDailyArticle("u2", { now: LATER, fetchFn });
		expect(again.url).toBe(first.url);
		expect(fetchFn.calls).toHaveLength(0);
		expect(extractVocabulary).toHaveBeenCalledTimes(1);
	});

	it("does not repeat an article on the next day", async () => {
		const today = await getDailyArticle("u1", { now: NOW, fetchFn: feeds() });
		const tomorrow = await getDailyArticle("u1", { now: TOMORROW, fetchFn: feeds() });
		expect(tomorrow.url).not.toBe(today.url);
		expect(db.dailyArticle.rows).toHaveLength(2);
	});

	it("handles concurrent first requests with a single article", async () => {
		const fetchFn = feeds();
		const [a, b] = await Promise.all([
			getDailyArticle("u1", { now: NOW, fetchFn }),
			getDailyArticle("u2", { now: NOW, fetchFn }),
		]);
		expect(a.url).toBe(b.url);
		expect(db.dailyArticle.rows).toHaveLength(1);
	});

	it("fetches the publisher page when the feed only has a teaser", async () => {
		db.reset();
		const teaserFeed = rssWith([
			{
				title: "Teaser only",
				url: "https://aeon.co/essays/teaser",
				date: "Sun, 29 Nov 2026 10:00:00 GMT",
				description: "A short teaser that is long enough to be shown as the description.",
			},
		]);
		const page = `<html><article>${Array.from({ length: 20 }, (_, i) => `<p>Full paragraph ${i} with considerably more substantive and elaborate content inside it.</p>`).join("")}</article></html>`;
		const fetchFn = fakeFetch([
			[AEON, () => textResponse(teaserFeed)],
			["https://aeon.co/essays/teaser", () => textResponse(page, "text/html; charset=utf-8")],
		]);
		const a = await getDailyArticle("u1", { now: NOW, fetchFn });
		expect(a.url).toBe("https://aeon.co/essays/teaser");
		expect(extractVocabulary.mock.calls[0]![0]).toContain("Full paragraph 0");
	});
});

describe("Daily Article — per-user vocabulary", () => {
	it("hides words the user already saved", async () => {
		await db.word.create({ data: { userId: "u1", word: "ephemeral", meanings: [] } });
		await db.word.create({ data: { userId: "u1", word: "corroborated", meanings: [] } });
		const a = await getDailyArticle("u1", { now: NOW, fetchFn: feeds() });
		expect(a.words.map((w) => w.word)).toEqual(["ubiquitous", "malleable"]);
		expect(a.skippedSaved).toEqual(["ephemeral", "corroborate"]);
		// another user still sees everything
		const b = await getDailyArticle("u2", { now: LATER, fetchFn: feeds() });
		expect(b.words).toHaveLength(4);
	});

	it("caps the number of words shown", () => {
		const view = toArticleView(
			{
				id: "1", date: "2026-11-30", url: "u", title: "t", source: "s", sourceId: "s", topic: "nonsense",
				description: "d", publishedAt: null, imageUrl: null, readingMinutes: null, bodyText: "",
				words: Array.from({ length: 30 }, (_, i) => word(`word${String.fromCharCode(97 + (i % 26))}${i}`)),
				engine: "ai", extractedAt: null, createdAt: NOW,
			},
			new Set(),
		);
		expect(view.words).toHaveLength(12);
		expect(view.topic).toBe("general"); // unknown topics fall back safely
	});
});

describe("Daily Article — vocabulary difficulty", () => {
	it("drops everyday words picked by the dictionary engine, keeping unknown-frequency words", async () => {
		const { dropEverydayWords } = await import("./index");
		const fetchFn = fakeFetch([
			["sp=exposure", () => jsonResponse([{ word: "exposure", tags: ["f:32.7"] }])],
			["sp=ubiquitous", () => jsonResponse([{ word: "ubiquitous", tags: ["f:2.7"] }])],
			// "corroborate" lookup fails → kept (never lose words because a check failed)
		]);
		const kept = await dropEverydayWords([word("exposure"), word("ubiquitous"), word("corroborate")], fetchFn);
		expect(kept.map((w) => w.word)).toEqual(["ubiquitous", "corroborate"]);
	});

	it("trusts the AI engine's picks without a frequency check", async () => {
		extractVocabulary.mockResolvedValue({ engine: "ai", words: [word("exposure")], skippedSaved: [] });
		const fetchFn = feeds({ "sp=exposure": JSON.stringify([{ word: "exposure", tags: ["f:32.7"] }]) });
		const a = await getDailyArticle("u1", { now: NOW, fetchFn });
		expect(a.words.map((w) => w.word)).toEqual(["exposure"]);
		expect(fetchFn.calls.some((c) => c.includes("sp=exposure"))).toBe(false);
	});
});

describe("Daily Article — failures and fallbacks", () => {
	it("falls back to Wikipedia's featured article when every feed is down", async () => {
		const fetchFn = fakeFetch([
			[
				"api.wikimedia.org/feed/v1/wikipedia/en/featured/2026/11/30",
				() =>
					jsonResponse({
						tfa: {
							titles: { normalized: "Byzantine Empire" },
							extract: "The Byzantine Empire was the continuation of the Roman Empire. It endured for a millennium.",
							content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Byzantine_Empire" } },
						},
					}),
			],
		]);
		const a = await getDailyArticle("u1", { now: NOW, fetchFn });
		expect(a).toMatchObject({ source: "Wikipedia", title: "Byzantine Empire", topic: "general" });
	});

	it("throws ArticleUnavailableError when nothing is reachable, then backs off", async () => {
		const fetchFn = fakeFetch([]);
		await expect(getDailyArticle("u1", { now: NOW, fetchFn })).rejects.toBeInstanceOf(ArticleUnavailableError);
		const calls = fetchFn.calls.length;
		await expect(getDailyArticle("u1", { now: NOW, fetchFn })).rejects.toBeInstanceOf(ArticleUnavailableError);
		expect(fetchFn.calls.length).toBe(calls); // cooldown: no second round of requests
		expect(db.dailyArticle.rows).toHaveLength(0);
	});

	it("keeps the article when vocabulary extraction fails, and retries extraction later", async () => {
		extractVocabulary.mockRejectedValueOnce(new Error("dictionary down"));
		const a = await getDailyArticle("u1", { now: NOW, fetchFn: feeds() });
		expect(a.engine).toBe("none");
		expect(a.words).toEqual([]);

		// Too soon: no retry yet
		await ensureDailyArticle({ now: NOW, fetchFn: feeds() });
		expect(extractVocabulary).toHaveBeenCalledTimes(1);

		// Make the stored attempt look old enough to retry
		// (relative to the test's clock, not the real one — keeps the test date-independent)
		db.dailyArticle.rows[0]!.extractedAt = new Date(LATER.getTime() - 60 * 60 * 1000);
		const retried = await getDailyArticle("u1", { now: LATER, fetchFn: feeds() });
		expect(retried.url).toBe(a.url); // same article
		expect(retried.engine).toBe("dictionary");
		expect(retried.words).toHaveLength(4);
	});
});
