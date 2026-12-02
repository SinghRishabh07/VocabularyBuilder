/**
 * Single source of truth for app navigation (desktop header + mobile bottom bar).
 *
 * Primary sections are always visible; everything else lives under "More",
 * grouped by purpose. `activeNavItem()` decides what is highlighted, including
 * the More button itself when the current page belongs to the More menu.
 */
import {
	Home,
	Library,
	Brain,
	Sparkles,
	Newspaper,
	MessageSquareQuote,
	ListChecks,
	ScanText,
	ChartColumn,
	User,
} from "@lucide/svelte";
import type { Component } from "svelte";

export type NavItem = {
	href: string;
	label: string;
	/** One-line hint shown in the More menu */
	description?: string;
	icon: Component<{ size?: number; strokeWidth?: number; class?: string }>;
};

export type NavGroup = { label: string; items: NavItem[] };

export const PRIMARY_NAV: NavItem[] = [
	{ href: "/dashboard", label: "Home", icon: Home },
	{ href: "/vocabulary", label: "Collection", icon: Library },
	{ href: "/revise", label: "Revise", icon: Brain },
];

export const MORE_NAV: NavGroup[] = [
	{
		label: "Daily",
		items: [
			{ href: "/word-of-the-day", label: "Word of the Day", description: "One new word, every day", icon: Sparkles },
			{ href: "/idioms", label: "Daily Idioms", description: "Five new idioms a day", icon: MessageSquareQuote },
			{ href: "/article", label: "Daily Article", description: "Read and pick up new words", icon: Newspaper },
		],
	},
	{
		label: "Build vocabulary",
		items: [
			{ href: "/bulk-lookup", label: "Bulk Lookup", description: "Look up a whole list at once", icon: ListChecks },
			{ href: "/analyze", label: "Analyze text", description: "Find words in a paragraph", icon: ScanText },
		],
	},
	{
		label: "You",
		items: [
			{ href: "/progress", label: "Progress", description: "Streaks, goals and stats", icon: ChartColumn },
			{ href: "/profile", label: "Profile", description: "Account and settings", icon: User },
		],
	},
];

export const MORE_ITEMS: NavItem[] = MORE_NAV.flatMap((g) => g.items);

function matches(path: string, href: string): boolean {
	return path === href || path.startsWith(`${href}/`);
}

/** Which nav item is active for a path, and whether it lives under More. */
export function activeNavItem(path: string): { href: string | null; inMore: boolean } {
	const primary = PRIMARY_NAV.find((i) => matches(path, i.href));
	if (primary) return { href: primary.href, inMore: false };
	const more = MORE_ITEMS.find((i) => matches(path, i.href));
	if (more) return { href: more.href, inMore: true };
	return { href: null, inMore: false };
}
