/**
 * Daily Idioms — five idioms per user per UTC day.
 *
 * Selection: the curated pool shuffled with a per-user, per-day seed, skipping
 * idioms the user was already shown or has saved. When the pool runs low,
 * more are discovered from Wiktionary's "English idioms" category (and only
 * kept if a dictionary can define them). Definitions come from the dictionary
 * sources; if they're unreachable, the pool's curated meaning is used. The
 * day's set is persisted so it stays identical all day.
 */
import { prisma } from "$lib/prisma";
import { isMultiWord } from "$lib/phrases";
import { fetchWithTimeout, hashString, isUniqueViolation, seededShuffle, utcDayKey } from "$lib/server/daily";
import { entriesToDetails, lookupWordDetailed } from "$lib/server/dictionary";
import type { DailyIdiom, DailyIdiomsView, DictEntry } from "$lib/types";
import type { Prisma } from "../../../../generated/prisma/client";
import { IDIOM_POOL, type PoolIdiom } from "./pool";

export const IDIOMS_PER_DAY = 5;
/** Dictionary lookups per day's selection (each idiom ≈ 1–3 requests) */
const MAX_LOOKUPS = 10;
const USER_AGENT = "VocabVault/1.0 (vocabulary learning app; dictionary lookup)";

export class DailyIdiomsUnavailableError extends Error {}

type Candidate = { phrase: string; curated: PoolIdiom | null };
type Row = { id: string; userId: string; date: string; items: unknown };

/** Shape an idiom from dictionary entries (preferred) and/or the curated pool entry. */
export function buildIdiom(phrase: string, entries: DictEntry[] | null, curated: PoolIdiom | null): DailyIdiom | null {
	const examples: string[] = [];
	let meanings: DailyIdiom["meanings"] = [];
	if (entries?.length) {
		const details = entriesToDetails(
			entries.map((e) => ({ ...e, word: phrase })),
			{ synonyms: [], antonyms: [] },
		);
		meanings = details.meanings.map((m) => ({ pos: m.pos, definitions: m.definitions.slice(0, 2) }));
		// Skip "examples" that are just the idiom itself or a fragment
		const minWords = phrase.split(" ").length + 2;
		for (const m of details.meanings) examples.push(...m.examples.filter((x) => x.split(/\s+/).length >= minWords));
	}
	const source: DailyIdiom["source"] = meanings.length ? "dictionary" : "curated";
	if (!meanings.length) {
		if (!curated) return null;
		meanings = [{ pos: curated.pos, definitions: [curated.meaning] }];
	}
	// The curated example always shows the idiom in natural use
	if (curated) examples.unshift(curated.example);
	return { phrase, meanings, examples: [...new Set(examples)].slice(0, 2), source };
}

/**
 * More idioms from Wiktionary's "English idioms" category (~10k entries),
 * starting at a seeded alphabetical position. Multi-word, lowercase titles only.
 */
export async function discoverIdioms(seed: string, excluded: Set<string>, fetchFn: typeof fetch = fetch): Promise<string[]> {
	const letters = "abcdefghiklmnoprstuw";
	const h = hashString(seed);
	const prefix = letters[h % letters.length]! + "aeiou"[(h >>> 8) % 5]!;
	const params = new URLSearchParams({
		action: "query",
		list: "categorymembers",
		cmtitle: "Category:English idioms",
		cmtype: "page",
		cmlimit: "100",
		cmstartsortkeyprefix: prefix,
		format: "json",
	});
	try {
		const res = await fetchWithTimeout(fetchFn, `https://en.wiktionary.org/w/api.php?${params}`, 6000, {
			headers: { Accept: "application/json", "User-Agent": USER_AGENT, "Api-User-Agent": USER_AGENT },
		});
		if (!res.ok) return [];
		const data = (await res.json()) as { query?: { categorymembers?: { title?: string }[] } };
		return (data.query?.categorymembers ?? [])
			.map((m) => m.title ?? "")
			.filter((t) => /^[a-z][a-z' ,-]+$/.test(t) && isMultiWord(t) && t.split(" ").length <= 6)
			.filter((t) => !excluded.has(t));
	} catch {
		return [];
	}
}

function parseItems(raw: unknown): DailyIdiom[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter(
		(i): i is DailyIdiom => Boolean(i) && typeof (i as DailyIdiom).phrase === "string" && Array.isArray((i as DailyIdiom).meanings),
	);
}

async function createDailyIdioms(userId: string, date: string, fetchFn: typeof fetch): Promise<Row> {
	const [previous, saved] = await Promise.all([
		prisma.dailyIdioms.findMany({ where: { userId }, select: { items: true } }),
		prisma.word.findMany({ where: { userId }, select: { word: true } }),
	]);
	const excluded = new Set([
		...previous.flatMap((p) => parseItems(p.items).map((i) => i.phrase)),
		...saved.map((s) => s.word.toLowerCase()),
	]);

	const candidates: Candidate[] = seededShuffle(IDIOM_POOL, `${userId}:${date}:idioms`)
		.filter((p) => !excluded.has(p.phrase))
		.map((p) => ({ phrase: p.phrase, curated: p }));
	if (candidates.length < IDIOMS_PER_DAY * 2) {
		const found = await discoverIdioms(`${userId}:${date}`, excluded, fetchFn);
		candidates.push(...seededShuffle(found, date).map((phrase) => ({ phrase, curated: null })));
	}

	const items: DailyIdiom[] = [];
	let lookups = 0;
	let dictionaryDown = false;
	for (const c of candidates) {
		if (items.length >= IDIOMS_PER_DAY) break;
		let entries: DictEntry[] | null = null;
		if (!dictionaryDown && lookups < MAX_LOOKUPS) {
			lookups++;
			try {
				entries = (await lookupWordDetailed(c.phrase, fetchFn)).entries;
			} catch {
				dictionaryDown = true; // stop asking; use curated meanings for the rest
			}
		}
		const idiom = buildIdiom(c.phrase, entries, c.curated);
		if (idiom) items.push(idiom);
	}
	if (!items.length) {
		throw new DailyIdiomsUnavailableError(
			dictionaryDown
				? "Couldn't reach the dictionary. Please try again shortly."
				: "You've already seen or saved every idiom we have. Check back tomorrow!",
		);
	}

	try {
		return await prisma.dailyIdioms.create({
			data: { userId, date, items: items as unknown as Prisma.InputJsonValue },
		});
	} catch (err) {
		if (isUniqueViolation(err)) {
			const existing = await prisma.dailyIdioms.findUnique({ where: { userId_date: { userId, date } } });
			if (existing) return existing;
		}
		throw err;
	}
}

const inflight = new Map<string, Promise<Row>>();

export async function getDailyIdioms(
	userId: string,
	{ now = new Date(), fetchFn = fetch }: { now?: Date; fetchFn?: typeof fetch } = {},
): Promise<DailyIdiomsView> {
	const date = utcDayKey(now);
	let row: Row | null = await prisma.dailyIdioms.findUnique({ where: { userId_date: { userId, date } } });
	if (!row) {
		const key = `${userId}:${date}`;
		let pending = inflight.get(key);
		if (!pending) {
			pending = createDailyIdioms(userId, date, fetchFn).finally(() => inflight.delete(key));
			inflight.set(key, pending);
		}
		row = await pending;
	}
	const items = parseItems(row.items);
	const saved = await prisma.word.findMany({
		where: { userId, word: { in: items.map((i) => i.phrase) } },
		select: { word: true },
	});
	const savedSet = new Set(saved.map((s) => s.word));
	return { date: row.date, idioms: items.map((i) => ({ ...i, inCollection: savedSet.has(i.phrase) })) };
}
