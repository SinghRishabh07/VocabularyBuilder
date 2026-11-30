/**
 * Word of the Day — one word per user per UTC day.
 *
 * Selection: the curated pool is shuffled with a per-user, per-day seed; words
 * the user has saved or was already shown are skipped. When the pool runs low,
 * related words are discovered via Datamuse (frequency-filtered, so they stay
 * "advanced but useful"). The first candidate the dictionary knows becomes the
 * word, and its full entry is persisted so it stays identical all day.
 *
 * Fallbacks: if the dictionary is down, the pool's bundled definition is used
 * (source "offline") and upgraded to the full entry on a later visit.
 */
import { prisma } from "$lib/prisma";
import { isCommon } from "$lib/server/analyzer/text";
import {
	fetchWithTimeout,
	isUniqueViolation,
	seededShuffle,
	utcDayKey,
} from "$lib/server/daily";
import { entriesToDetails, lookupWord } from "$lib/server/dictionary";
import { getRelations } from "$lib/server/relations";
import type { DailyWordDetails, DailyWordView, DictEntry, WordRelations } from "$lib/types";
import type { Prisma } from "../../../../generated/prisma/client";
import { WORD_POOL, type PoolWord } from "./pool";

export class DailyWordUnavailableError extends Error {}

/** Dictionary lookups to attempt before falling back to the offline definition */
const MAX_DICTIONARY_TRIES = 6;
/** Below this many fresh pool words, also discover related words */
const DISCOVER_BELOW = 10;
/** Datamuse frequency band (occurrences per million words) for discovered words */
const MIN_FREQ = 0.1;
const MAX_FREQ = 8;
const UPGRADE_RETRY_MS = 10 * 60 * 1000;

type Candidate = { word: string; fallback: PoolWord | null };
type DailyWordRow = {
	id: string;
	userId: string;
	date: string;
	word: string;
	details: unknown;
	source: string;
};

/** Kept for existing imports — the shared implementation lives in dictionary.ts */
export const buildDetails = entriesToDetails;

function offlineDetails(p: PoolWord, relations: WordRelations): DailyWordDetails {
	return {
		phonetic: null,
		meanings: [{ pos: p.pos, definitions: [p.definition], examples: [] }],
		synonyms: relations.synonyms,
		antonyms: relations.antonyms,
	};
}

/** This user's pool order for the day, minus excluded words. */
export function orderCandidates(
	userId: string,
	date: string,
	excluded: Set<string>,
	pool: readonly PoolWord[] = WORD_POOL,
): PoolWord[] {
	return seededShuffle(pool, `${userId}:${date}`).filter((w) => !excluded.has(w.word));
}

/** Related, moderately rare words (Datamuse "means like") for users who exhausted the pool. */
export async function discoverCandidates(
	seeds: string[],
	excluded: Set<string>,
	fetchFn: typeof fetch = fetch,
): Promise<string[]> {
	const found: string[] = [];
	const seen = new Set<string>();
	for (const seed of seeds.slice(0, 4)) {
		try {
			const res = await fetchWithTimeout(
				fetchFn,
				`https://api.datamuse.com/words?ml=${encodeURIComponent(seed)}&md=f&max=50`,
				4000,
				{ headers: { Accept: "application/json" } },
			);
			if (!res.ok) continue;
			const data = (await res.json()) as { word?: string; tags?: string[] }[];
			for (const d of Array.isArray(data) ? data : []) {
				const w = d.word?.toLowerCase() ?? "";
				const f = Number(d.tags?.find((t) => t.startsWith("f:"))?.slice(2));
				if (!/^[a-z]{5,}$/.test(w) || seen.has(w) || excluded.has(w) || isCommon(w)) continue;
				if (!Number.isFinite(f) || f < MIN_FREQ || f > MAX_FREQ) continue;
				seen.add(w);
				found.push(w);
			}
		} catch {
			/* discovery is best-effort */
		}
	}
	return found;
}

function parseDetails(raw: unknown): DailyWordDetails {
	const d = (raw ?? {}) as Partial<DailyWordDetails>;
	return {
		phonetic: typeof d.phonetic === "string" ? d.phonetic : null,
		meanings: Array.isArray(d.meanings) ? d.meanings : [],
		synonyms: Array.isArray(d.synonyms) ? d.synonyms : [],
		antonyms: Array.isArray(d.antonyms) ? d.antonyms : [],
	};
}

function toView(row: DailyWordRow, inCollection: boolean): DailyWordView {
	return {
		date: row.date,
		word: row.word,
		source: row.source === "offline" ? "offline" : "dictionary",
		inCollection,
		...parseDetails(row.details),
	};
}

async function resolveDetails(
	word: string,
	fetchFn: typeof fetch,
): Promise<{ details: DailyWordDetails } | "unknown" | "unavailable"> {
	let entries: DictEntry[] | null;
	try {
		entries = await lookupWord(word, fetchFn);
	} catch {
		return "unavailable";
	}
	if (!entries) return "unknown";
	const relations = await getRelations(word, { entries, fetchFn });
	const details = entriesToDetails(entries, relations);
	return details.meanings.length ? { details } : "unknown";
}

async function createDailyWord(userId: string, date: string, fetchFn: typeof fetch): Promise<DailyWordRow> {
	const [saved, shown] = await Promise.all([
		prisma.word.findMany({ where: { userId }, select: { word: true } }),
		prisma.dailyWord.findMany({
			where: { userId },
			select: { word: true, date: true },
			orderBy: { date: "asc" },
		}),
	]);
	const savedSet = new Set(saved.map((w) => w.word.toLowerCase()));
	const shownSet = new Set(shown.map((w) => w.word.toLowerCase()));
	const excluded = new Set([...savedSet, ...shownSet]);
	const poolByWord = new Map(WORD_POOL.map((p) => [p.word, p]));

	const candidates: Candidate[] = orderCandidates(userId, date, excluded).map((p) => ({
		word: p.word,
		fallback: p,
	}));
	if (candidates.length < DISCOVER_BELOW) {
		const seeds = seededShuffle([...shownSet, ...savedSet], date);
		const discovered = await discoverCandidates(seeds, excluded, fetchFn);
		candidates.push(...discovered.map((word) => ({ word, fallback: null })));
	}
	if (!candidates.length) {
		// Everything has been shown: repeat the least recently shown unsaved word
		for (const s of shown) {
			if (!savedSet.has(s.word)) candidates.push({ word: s.word, fallback: poolByWord.get(s.word) ?? null });
		}
	}
	if (!candidates.length) {
		throw new DailyWordUnavailableError(
			"You've already saved every word we could suggest. Impressive! Check back tomorrow.",
		);
	}

	let chosen: { word: string; details: DailyWordDetails; source: "dictionary" | "offline" } | null = null;
	for (const c of candidates.slice(0, MAX_DICTIONARY_TRIES)) {
		const r = await resolveDetails(c.word, fetchFn);
		if (r === "unavailable") break; // dictionary is down — don't keep hammering it
		if (r === "unknown") continue;
		chosen = { word: c.word, details: r.details, source: "dictionary" };
		break;
	}
	if (!chosen) {
		const offline = candidates.find((c) => c.fallback);
		if (!offline?.fallback) {
			throw new DailyWordUnavailableError("Couldn't reach the dictionary. Please try again shortly.");
		}
		const relations = await getRelations(offline.word, { fetchFn });
		chosen = { word: offline.word, details: offlineDetails(offline.fallback, relations), source: "offline" };
	}

	try {
		return await prisma.dailyWord.create({
			data: {
				userId,
				date,
				word: chosen.word,
				details: chosen.details as unknown as Prisma.InputJsonValue,
				source: chosen.source,
			},
		});
	} catch (err) {
		// Another request (other tab / server instance) created today's word first
		if (isUniqueViolation(err)) {
			const existing = await prisma.dailyWord.findUnique({ where: { userId_date: { userId, date } } });
			if (existing) return existing;
		}
		throw err;
	}
}

const lastUpgradeAttempt = new Map<string, number>();

/** Offline word from earlier today: try once in a while to fetch the full entry (same word). */
async function upgradeOffline(row: DailyWordRow, fetchFn: typeof fetch): Promise<DailyWordRow> {
	const last = lastUpgradeAttempt.get(row.id) ?? 0;
	if (Date.now() - last < UPGRADE_RETRY_MS) return row;
	lastUpgradeAttempt.set(row.id, Date.now());
	const r = await resolveDetails(row.word, fetchFn);
	if (typeof r === "string") return row;
	lastUpgradeAttempt.delete(row.id);
	return prisma.dailyWord.update({
		where: { id: row.id },
		data: { details: r.details as unknown as Prisma.InputJsonValue, source: "dictionary" },
	});
}

/** De-duplicates concurrent first requests of the day within this process. */
const inflight = new Map<string, Promise<DailyWordRow>>();

export async function getDailyWord(
	userId: string,
	{ now = new Date(), fetchFn = fetch }: { now?: Date; fetchFn?: typeof fetch } = {},
): Promise<DailyWordView> {
	const date = utcDayKey(now);
	let row: DailyWordRow | null = await prisma.dailyWord.findUnique({
		where: { userId_date: { userId, date } },
	});
	if (!row) {
		const key = `${userId}:${date}`;
		let pending = inflight.get(key);
		if (!pending) {
			pending = createDailyWord(userId, date, fetchFn).finally(() => inflight.delete(key));
			inflight.set(key, pending);
		}
		row = await pending;
	} else if (row.source === "offline") {
		row = await upgradeOffline(row, fetchFn);
	}

	const saved = await prisma.word.findUnique({
		where: { userId_word: { userId, word: row.word } },
		select: { id: true },
	});
	return toView(row, Boolean(saved));
}

/** Today's word if it was already picked (cheap: no selection, no upstream calls). */
export async function peekDailyWord(userId: string, now: Date = new Date()): Promise<string | null> {
	const row = await prisma.dailyWord.findUnique({
		where: { userId_date: { userId, date: utcDayKey(now) } },
		select: { word: true },
	});
	return row?.word ?? null;
}
