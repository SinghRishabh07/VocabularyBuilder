import { describe, expect, it } from "vitest";
import { chunk, parseWordList } from "./bulkWords";

describe("parseWordList", () => {
	it("splits on new lines, commas and spaces", () => {
		expect(parseWordList("ubiquitous\nephemeral, pragmatic  laconic;terse\tcurt").words).toEqual([
			"ubiquitous", "ephemeral", "pragmatic", "laconic", "terse", "curt",
		]);
	});

	it("normalizes case and whitespace and de-duplicates (reporting duplicates once)", () => {
		const r = parseWordList("  Ephemeral \n ephemeral, EPHEMERAL, laconic, Laconic ");
		expect(r.words).toEqual(["ephemeral", "laconic"]);
		expect(r.duplicates).toEqual(["ephemeral", "laconic"]);
	});

	it("strips list numbering, bullets and quotes, keeps hyphens and apostrophes", () => {
		expect(parseWordList("1. “serendipity”\n2) well-being\n• o'clock.\n- naïve!").words).toEqual([
			"serendipity", "well-being", "o'clock", "naïve",
		]);
	});

	it("reports tokens that are not words, without guessing corrections", () => {
		const r = parseWordList("hello h3llo foo@bar recieve 42 ---");
		expect(r.words).toEqual(["hello", "recieve"]); // misspellings pass through; the dictionary decides
		expect(r.invalid).toEqual(["h3llo", "foo@bar"]); // pure numbers/punctuation are dropped silently
	});

	it("returns nothing for empty or junk input", () => {
		expect(parseWordList("").words).toEqual([]);
		expect(parseWordList(" ,,, \n\n 123 ").words).toEqual([]);
	});

	it("caps the list and counts what was dropped", () => {
		const r = parseWordList("alpha beta gamma delta alpha", 2);
		expect(r.words).toEqual(["alpha", "beta"]);
		expect(r.overLimit).toBe(2);
		expect(r.duplicates).toEqual(["alpha"]);
	});

	it("chunk splits arrays", () => {
		expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
		expect(chunk([], 3)).toEqual([]);
	});
});
