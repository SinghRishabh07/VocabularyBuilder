import { describe, expect, it } from "vitest";
import { canonicalUrl, decodeEntities, extractArticleText, htmlToText, parseFeed } from "./feed";
import { classifyTopic } from "./sources";
import { ATOM_FEED, RSS_FEED } from "./fixtures";

describe("parseFeed", () => {
	it("parses RSS items: CDATA, images, categories, boilerplate removal", () => {
		const items = parseFeed(RSS_FEED);
		expect(items).toHaveLength(2); // the broken item is skipped
		const [essay] = items;
		expect(essay).toMatchObject({
			title: "The Ubiquitous Ambiguity of Memory",
			url: "https://magazine.example/essays/memory?utm_source=rss&utm_medium=feed",
			imageUrl: "https://img.example/memory.jpg",
			categories: ["Psychology"],
		});
		expect(essay!.publishedAt?.toISOString()).toBe("2026-11-29T10:00:00.000Z");
		expect(essay!.description).toBe(
			"Our recollections are malleable, idiosyncratic and surprisingly ephemeral — and that may be a feature.",
		);
		expect(essay!.content).toContain("reconstructive");
		expect(essay!.content).not.toContain("alert");
	});

	it("parses Atom entries with escaped HTML and numeric entities", () => {
		const [entry] = parseFeed(ATOM_FEED);
		expect(entry).toMatchObject({
			title: "Spain’s election: a precarious coalition emerges",
			url: "https://news.example/articles/election-1",
			description: "An unprecedented result leaves the government in a precarious position.",
			categories: ["Politics"],
		});
		expect(entry!.publishedAt?.toISOString()).toBe("2026-11-30T06:00:00.000Z");
	});

	it("returns nothing for garbage input instead of throwing", () => {
		expect(parseFeed("not xml at all")).toEqual([]);
		expect(parseFeed("")).toEqual([]);
	});
});

describe("text helpers", () => {
	it("decodes named and numeric entities", () => {
		expect(decodeEntities("Tom &amp; Jerry &#8212; &#x2019;s &ldquo;hi&rdquo; &bogus;")).toBe("Tom & Jerry — ’s “hi” &bogus;");
	});

	it("htmlToText strips tags and scripts, keeps paragraph breaks", () => {
		expect(htmlToText("<p>One <b>two</b></p><style>x{}</style><p>Three</p>")).toBe("One two\nThree");
	});

	it("canonicalUrl removes tracking params and fragments", () => {
		expect(canonicalUrl("https://www.bbc.co.uk/news/articles/abc?at_medium=RSS&at_campaign=rss#top")).toBe(
			"https://www.bbc.co.uk/news/articles/abc",
		);
		expect(canonicalUrl("https://x.example/a?id=5&utm_source=y")).toBe("https://x.example/a?id=5");
	});

	it("extractArticleText keeps article paragraphs and drops chrome", () => {
		const html = `<html><nav><p>Home · World · Business · Sport · Lots of navigation links here</p></nav>
			<article><h1>T</h1><p>The first substantive paragraph of the article, long enough to count as body text.</p>
			<p>Short.</p><aside><p>Related: an unrelated story that should be ignored by the extractor entirely.</p></aside>
			<p>The second substantive paragraph, which also comfortably exceeds the minimum length.</p></article>
			<footer><p>Copyright notice and other footer content that is long enough to be a paragraph.</p></footer></html>`;
		expect(extractArticleText(html).split("\n")).toEqual([
			"The first substantive paragraph of the article, long enough to count as body text.",
			"The second substantive paragraph, which also comfortably exceeds the minimum length.",
		]);
	});
});

describe("classifyTopic", () => {
	it("prefers category hints, then the source default", () => {
		expect(classifyTopic("science-technology", ["Climate change"], "Ice sheets")).toBe("environment");
		expect(classifyTopic("science-technology", [], "A new prime")).toBe("science-technology");
	});

	it("classifies general-interest sources from the title", () => {
		expect(classifyTopic("general", [], "Why inflation is so sticky")).toBe("economics-business");
		expect(classifyTopic("general", [], "A quiet afternoon")).toBe("general");
	});
});
