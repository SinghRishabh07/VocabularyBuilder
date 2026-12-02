import { describe, expect, it } from "vitest";
import { activeNavItem, MORE_ITEMS, MORE_NAV, PRIMARY_NAV } from "./navigation";

describe("navigation", () => {
	it("keeps the primary bar small and puts everything else under More", () => {
		expect(PRIMARY_NAV.map((i) => i.href)).toEqual(["/dashboard", "/vocabulary", "/revise"]);
		expect(MORE_ITEMS.map((i) => i.href).sort()).toEqual(
			["/analyze", "/article", "/bulk-lookup", "/idioms", "/profile", "/progress", "/word-of-the-day"].sort(),
		);
		expect(MORE_NAV.every((g) => g.items.length > 0)).toBe(true);
	});

	it("every app page is reachable from exactly one place", () => {
		const all = [...PRIMARY_NAV, ...MORE_ITEMS].map((i) => i.href);
		expect(new Set(all).size).toBe(all.length);
	});

	it("marks primary sections active", () => {
		expect(activeNavItem("/vocabulary")).toEqual({ href: "/vocabulary", inMore: false });
		expect(activeNavItem("/dashboard")).toEqual({ href: "/dashboard", inMore: false });
	});

	it("flags pages that live under More (so the More button lights up)", () => {
		expect(activeNavItem("/article")).toEqual({ href: "/article", inMore: true });
		expect(activeNavItem("/bulk-lookup")).toEqual({ href: "/bulk-lookup", inMore: true });
		expect(activeNavItem("/profile")).toEqual({ href: "/profile", inMore: true });
	});

	it("matches nested paths but not lookalike prefixes", () => {
		expect(activeNavItem("/revise/session")).toEqual({ href: "/revise", inMore: false });
		expect(activeNavItem("/articles-archive")).toEqual({ href: null, inMore: false });
		expect(activeNavItem("/")).toEqual({ href: null, inMore: false });
	});
});
