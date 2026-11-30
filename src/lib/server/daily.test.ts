import { describe, expect, it } from "vitest";
import { hashString, seededShuffle, utcDayKey } from "./daily";

describe("utcDayKey", () => {
	it("uses the UTC calendar day", () => {
		expect(utcDayKey(new Date("2026-11-30T23:59:59Z"))).toBe("2026-11-30");
		expect(utcDayKey(new Date("2026-12-01T00:00:00Z"))).toBe("2026-12-01");
	});

	it("is stable across the whole day (consistency across refreshes)", () => {
		const morning = utcDayKey(new Date("2026-11-30T00:00:01Z"));
		const night = utcDayKey(new Date("2026-11-30T23:00:00Z"));
		expect(morning).toBe(night);
	});
});

describe("seededShuffle", () => {
	const items = Array.from({ length: 50 }, (_, i) => i);

	it("returns the same order for the same seed", () => {
		expect(seededShuffle(items, "user-1:2026-11-30")).toEqual(seededShuffle(items, "user-1:2026-11-30"));
	});

	it("differs between users and days", () => {
		const a = seededShuffle(items, "user-1:2026-11-30");
		expect(seededShuffle(items, "user-2:2026-11-30")).not.toEqual(a);
		expect(seededShuffle(items, "user-1:2026-12-01")).not.toEqual(a);
	});

	it("is a permutation and does not mutate the input", () => {
		const copy = [...items];
		const out = seededShuffle(items, "x");
		expect([...out].sort((a, b) => a - b)).toEqual(copy);
		expect(items).toEqual(copy);
	});

	it("hashString is deterministic", () => {
		expect(hashString("abc")).toBe(hashString("abc"));
		expect(hashString("abc")).not.toBe(hashString("abd"));
	});
});
