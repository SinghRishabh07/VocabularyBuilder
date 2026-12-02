import { describe, expect, it } from "vitest";
import { isMultiWord, isPhraseLabel, toMeaningType } from "./phrases";

describe("phrase helpers", () => {
	it("keeps real parts of speech and maps phrase labels to 'phrase'", () => {
		expect(toMeaningType("Verb")).toBe("verb");
		expect(toMeaningType("adjective")).toBe("adjective");
		expect(toMeaningType("Phrase")).toBe("phrase");
		expect(toMeaningType("Proverb")).toBe("phrase");
		expect(toMeaningType("prepositional phrase")).toBe("phrase");
		expect(toMeaningType("idiom")).toBe("phrase");
		expect(toMeaningType("interjection")).toBe("noun"); // unchanged legacy fallback
		expect(toMeaningType(undefined)).toBe("noun");
	});

	it("recognizes phrase labels and multi-word text", () => {
		expect(isPhraseLabel("Proverb")).toBe(true);
		expect(isPhraseLabel("Noun")).toBe(false);
		expect(isMultiWord("break the ice")).toBe(true);
		expect(isMultiWord("  serendipity ")).toBe(false);
		expect(isMultiWord("well-being")).toBe(false);
	});
});
