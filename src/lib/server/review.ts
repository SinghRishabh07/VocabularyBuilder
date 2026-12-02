import { prisma } from "$lib/prisma";
import { splitPersonalNote } from "$lib/personalNoteSplit";
import { countByDateFromCreatedRows, currentStreak } from "$lib/server/progressStats";
import { ensureWordRelations } from "$lib/server/relations";
import { IDIOM_POOL } from "$lib/server/idioms/pool";
import { PHRASE_FILLER } from "$lib/phrases";
import {
	MASTERED_INTERVAL,
	STRUGGLING_MAX_INTERVAL,
	reviewPriority,
	weaknessScore,
	type PriorityInput,
} from "$lib/server/srs";
import type { MeaningType, ReviewActivity, ReviewItem, ReviewOverview, WordKind } from "$lib/types";

/** smart = mixed activities · flashcards = recall only · relations = synonyms & antonyms */
/** smart = mixed · flashcards = recall only · relations = synonyms & antonyms · idioms = idioms & phrases only */
export type ReviewMode = "smart" | "flashcards" | "relations" | "idioms";
export const REVIEW_MODES: readonly ReviewMode[] = ["smart", "flashcards", "relations", "idioms"];
export const SESSION_SIZES = [5, 10, 20] as const;
const NEW_WORDS_PER_SESSION = 4;
const MIN_WORDS_FOR_MCQ = 4;
const MAX_MEANING_LEN = 160;
/** Chance that an eligible word gets a synonym/antonym question in smart mode */
const RELATION_CHANCE = 0.3;
/** Words without relations looked up just-in-time when a session starts */
const ENRICH_PER_SESSION = 8;
/** Never hold up a session longer than this for lookups (they finish in the background) */
const ENRICH_BUDGET_MS = 3000;

function enrichWithinBudget(userId: string, ids: string[]): Promise<unknown> {
	if (!ids.length) return Promise.resolve();
	const work = ensureWordRelations(userId, ids, { limit: ENRICH_PER_SESSION }).catch(() => null);
	return Promise.race([work, new Promise((r) => setTimeout(r, ENRICH_BUDGET_MS))]);
}

type Candidate = PriorityInput & { id: string; word: string };
type Reason = ReviewItem["reason"];

function shuffle<T>(arr: T[]): T[] {
	const a = [...arr];
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j]!, a[i]!];
	}
	return a;
}

function truncate(s: string, n = MAX_MEANING_LEN): string {
	const t = s.trim().replace(/\s+/g, " ");
	return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

function escapeRe(s: string) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Pick which words go into a session:
 *  1. due words that were reviewed before (most urgent first),
 *  2. a few never-reviewed words (most recently added first),
 *  3. if still short, extra practice on the weakest not-yet-due words.
 */
function pickWords(all: Candidate[], size: number, now: Date): { c: Candidate; reason: Reason }[] {
	const due = all
		.filter((w) => w.reviewCount > 0 && w.reviewDueAt <= now)
		.sort((a, b) => reviewPriority(b, now) - reviewPriority(a, now));
	const fresh = all
		.filter((w) => w.reviewCount === 0)
		.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
	const practice = all
		.filter((w) => w.reviewCount > 0 && w.reviewDueAt > now)
		.sort((a, b) => weaknessScore(b, now) - weaknessScore(a, now));

	const picked: { c: Candidate; reason: Reason }[] = [];
	const used = new Set<string>();
	const take = (list: Candidate[], n: number, reason: (c: Candidate) => Reason) => {
		for (const c of list) {
			if (picked.length >= size || n <= 0) break;
			if (used.has(c.id)) continue;
			used.add(c.id);
			picked.push({ c, reason: reason(c) });
			n--;
		}
	};
	const dueReason = (c: Candidate): Reason =>
		c.lapseCount > 0 && c.reviewInterval < STRUGGLING_MAX_INTERVAL ? "struggling" : "due";

	const newSlots = Math.min(fresh.length, NEW_WORDS_PER_SESSION);
	take(due, size - newSlots, dueReason);
	take(fresh, size - picked.length, () => "new");
	take(due, size - picked.length, dueReason);
	take(practice, size - picked.length, (c) => (c.lapseCount > 0 ? "struggling" : "practice"));
	return picked;
}

/** Harder activities as a word becomes better known. */
function chooseActivity(
	c: Candidate,
	reason: Reason,
	canMcq: boolean,
	hasCloze: boolean,
): ReviewActivity {
	if (!canMcq) return hasCloze && c.reviewInterval >= 1 ? "fill-blank" : "flashcard";
	if (reason === "new") return Math.random() < 0.5 ? "flashcard" : "meaning-mcq";
	if (reason === "struggling") return Math.random() < 0.5 ? "meaning-mcq" : "flashcard";
	if (c.reviewInterval < 3) return Math.random() < 0.5 ? "meaning-mcq" : "word-mcq";
	if (hasCloze && Math.random() < 0.6) return "fill-blank";
	return Math.random() < 0.5 ? "word-mcq" : "meaning-mcq";
}

export type RelationKind = "synonym-mcq" | "antonym-mcq";
const ANSWER_FROM_TOP = 3;

type RelationTarget = { word: string; synonyms: string[]; antonyms: string[] };

/**
 * Wrong-answer candidates for a relation question, safest first:
 *  1. the user's other saved words, then
 *  2. those words' synonyms.
 * Any saved word whose word/synonyms/antonyms overlap the target's is skipped
 * entirely — it's too close in meaning to be an unambiguous wrong answer.
 */
export function relationDistractors(
	target: RelationTarget,
	others: RelationTarget[],
): string[][] {
	const near = new Set([target.word, ...target.synonyms, ...target.antonyms].map((w) => w.toLowerCase()));
	const heads: string[] = [];
	const related: string[] = [];
	for (const o of others) {
		if (o.word === target.word) continue;
		const group = [o.word, ...o.synonyms, ...o.antonyms].map((w) => w.toLowerCase());
		if (group.some((w) => near.has(w))) continue;
		heads.push(o.word);
		related.push(...o.synonyms);
	}
	return [heads, related];
}

/**
 * Multiple-choice question about a word's synonyms or antonyms.
 *
 * Wrong options never come from the word's own synonym/antonym lists, except
 * one deliberate trap: an antonym in a synonym question (and vice versa) —
 * that tests the *relationship*, not just familiarity with the words.
 * `distractorTiers` are used in order (each tier shuffled).
 * Returns null when there aren't enough safe distractors.
 */
export function buildRelationQuestion(
	target: RelationTarget,
	kind: RelationKind,
	distractorTiers: string[][],
	rand: () => number = Math.random,
): { answer: string; options: string[] } | null {
	const correctList = kind === "synonym-mcq" ? target.synonyms : target.antonyms;
	const trapList = kind === "synonym-mcq" ? target.antonyms : target.synonyms;
	if (!correctList.length) return null;

	// Lists are ordered best-first; answers come from the top few so they're recognisable
	const answerPool = correctList.slice(0, ANSWER_FROM_TOP);
	const answer = answerPool[Math.floor(rand() * answerPool.length)]!;
	const related = new Set([target.word, ...target.synonyms, ...target.antonyms].map((w) => w.toLowerCase()));
	const wrong: string[] = [];
	if (trapList.length) wrong.push(trapList[Math.floor(rand() * trapList.length)]!);

	const seen = new Set([...related, ...wrong]);
	for (const w of distractorTiers.flatMap((tier) => shuffleWith(tier, rand))) {
		if (wrong.length >= 3) break;
		const lw = w.toLowerCase();
		// Skip anything related to the target, including other forms of the word itself
		if (seen.has(lw) || lw.startsWith(target.word.slice(0, 5).toLowerCase())) continue;
		seen.add(lw);
		wrong.push(w);
	}
	if (wrong.length < 3) return null;
	return { answer, options: shuffleWith([answer, ...wrong], rand) };
}

function shuffleWith<T>(arr: T[], rand: () => number): T[] {
	const a = [...arr];
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[a[i], a[j]] = [a[j]!, a[i]!];
	}
	return a;
}

function pickRelationKind(d: { synonyms: string[]; antonyms: string[] }): RelationKind | null {
	const kinds: RelationKind[] = [];
	if (d.synonyms.length) kinds.push("synonym-mcq");
	if (d.antonyms.length) kinds.push("antonym-mcq");
	if (!kinds.length) return null;
	return kinds[Math.floor(Math.random() * kinds.length)]!;
}

// ── Idiom questions ──────────────────────────────────────

export type IdiomActivity = "meaning-mcq" | "word-mcq" | "fill-blank";
type IdiomPair = { phrase: string; meaning: string };

/**
 * Blank out one key word of an idiom: "spill the beans" → "spill the _____" (beans).
 * Filler words (the, my, someone's…) are never blanked. Null if nothing suitable.
 */
export function idiomBlank(phrase: string, rand: () => number = Math.random): { cloze: string; answerForm: string } | null {
	const words = phrase.split(" ");
	const keys = words
		.map((w, i) => ({ w: w.replace(/[^\p{L}'-]/gu, ""), i }))
		.filter(({ w }) => w.length >= 3 && !PHRASE_FILLER.has(w.toLowerCase()));
	if (words.length < 2 || !keys.length) return null;
	// Prefer the more distinctive (longer) words
	keys.sort((a, b) => b.w.length - a.w.length);
	const pick = keys[Math.floor(rand() * Math.min(2, keys.length))]!;
	const cloze = words.map((w, i) => (i === pick.i ? w.replace(pick.w, "_____") : w)).join(" ");
	return { cloze, answerForm: pick.w };
}

/**
 * Build one idiom question. Wrong options come from other idioms (the user's
 * own first, then the curated pool), never from plain words.
 */
export function buildIdiomQuestion(
	target: IdiomPair,
	activity: IdiomActivity,
	distractorTiers: IdiomPair[][],
	rand: () => number = Math.random,
): { activity: IdiomActivity; options?: string[]; cloze?: string; answerForm?: string } | null {
	if (activity === "fill-blank") {
		const blank = idiomBlank(target.phrase, rand);
		return blank ? { activity, ...blank } : null;
	}
	const seenPhrases = new Set([target.phrase.toLowerCase()]);
	const seenMeanings = new Set([target.meaning.toLowerCase()]);
	const wrong: IdiomPair[] = [];
	for (const d of distractorTiers.flatMap((t) => shuffleWith(t, rand))) {
		if (wrong.length >= 3) break;
		const p = d.phrase.toLowerCase();
		const m = d.meaning.toLowerCase();
		if (seenPhrases.has(p) || seenMeanings.has(m)) continue;
		seenPhrases.add(p);
		seenMeanings.add(m);
		wrong.push(d);
	}
	if (wrong.length < 3) return null;
	const options =
		activity === "meaning-mcq"
			? [target.meaning, ...wrong.map((w) => truncate(w.meaning))]
			: [target.phrase, ...wrong.map((w) => w.phrase)];
	return { activity, options: shuffleWith(options, rand) };
}

export function chooseIdiomActivity(rand: () => number = Math.random): IdiomActivity {
	const all: IdiomActivity[] = ["meaning-mcq", "word-mcq", "fill-blank"];
	return all[Math.floor(rand() * all.length)]!;
}

const CURATED_IDIOMS: IdiomPair[] = IDIOM_POOL.map((p) => ({ phrase: p.phrase, meaning: p.meaning }));

type Detail = {
	id: string;
	word: string;
	kind: WordKind;
	synonyms: string[];
	antonyms: string[];
	meanings: {
		type: MeaningType;
		dictionaryMeaning: string | null;
		personalMeaning: string | null;
		examples: { dictionaryExample: string | null; personalExample: string | null }[];
	}[];
};

function primaryMeaning(d: Detail): { pos: MeaningType; meaning: string } | null {
	for (const m of d.meanings) {
		const text = m.dictionaryMeaning?.trim() || splitPersonalNote(m.personalMeaning).body.trim();
		if (text) return { pos: m.type, meaning: truncate(text) };
	}
	return null;
}

function findCloze(d: Detail): { cloze: string; answerForm: string; example: string } | null {
	// "mitigate" should also match "mitigating"; "remedy" → "remedies"
	const stem = d.word.length > 4 ? d.word.replace(/[ey]$/, "") : d.word;
	const re = new RegExp(`\\b(${escapeRe(stem)}[a-z]{0,5})\\b`, "i");
	for (const m of d.meanings) {
		for (const ex of m.examples) {
			for (const sentence of [ex.dictionaryExample, ex.personalExample]) {
				if (!sentence) continue;
				const match = sentence.match(re);
				if (match?.[1]) {
					return {
						cloze: sentence.replace(re, "_____"),
						answerForm: match[1],
						example: sentence,
					};
				}
			}
		}
	}
	return null;
}

function anyExample(d: Detail): string | null {
	for (const m of d.meanings)
		for (const ex of m.examples) {
			const s = ex.dictionaryExample || ex.personalExample;
			if (s) return s;
		}
	return null;
}

export async function buildSession(
	userId: string,
	mode: ReviewMode,
	size: number,
	now: Date = new Date(),
): Promise<ReviewItem[]> {
	if (mode === "relations") {
		// Look up relations for a few older words first so they can take part
		const missing = await prisma.word.findMany({
			where: { userId, relationsFetchedAt: null, synonyms: { isEmpty: true }, antonyms: { isEmpty: true } },
			select: { id: true },
			orderBy: { createdAt: "desc" },
			take: ENRICH_PER_SESSION,
		});
		await enrichWithinBudget(userId, missing.map((m) => m.id));
	}

	// Lightweight scheduling fields for every word; full details only for what we use
	const all: Candidate[] = await prisma.word.findMany({
		where: {
			userId,
			meanings: { some: {} },
			...(mode === "idioms" ? { kind: "idiom" as const } : {}),
			...(mode === "relations"
				? { OR: [{ synonyms: { isEmpty: false } }, { antonyms: { isEmpty: false } }] }
				: {}),
		},
		select: {
			id: true,
			word: true,
			createdAt: true,
			reviewEase: true,
			reviewInterval: true,
			reviewDueAt: true,
			lastReviewedAt: true,
			reviewCount: true,
			correctCount: true,
			lapseCount: true,
		},
	});
	if (!all.length) return [];

	const picked = pickWords(all, size, now);
	const pickedIds = new Set(picked.map((p) => p.c.id));

	if (mode === "smart") {
		// Best-effort: older words get synonyms/antonyms so they can have relation questions
		await enrichWithinBudget(userId, [...pickedIds]);
	}
	const distractorIds = shuffle(all.filter((w) => !pickedIds.has(w.id)))
		.slice(0, 40)
		.map((w) => w.id);

	const details: Detail[] = await prisma.word.findMany({
		where: { userId, id: { in: [...pickedIds, ...distractorIds] } },
		select: {
			id: true,
			word: true,
			kind: true,
			synonyms: true,
			antonyms: true,
			meanings: {
				orderBy: { id: "asc" },
				select: {
					type: true,
					dictionaryMeaning: true,
					personalMeaning: true,
					examples: { select: { dictionaryExample: true, personalExample: true } },
				},
			},
		},
	});
	const byId = new Map(details.map((d) => [d.id, d]));

	// Pool of (word, meaning) pairs to draw wrong options from
	const pool = details
		.map((d) => ({ id: d.id, word: d.word, pm: primaryMeaning(d) }))
		.filter((p): p is { id: string; word: string; pm: { pos: MeaningType; meaning: string } } => !!p.pm);
	const canMcq = pool.length >= MIN_WORDS_FOR_MCQ;
	const savedIdioms: IdiomPair[] = details
		.filter((d) => d.kind === "idiom")
		.map((d) => ({ phrase: d.word, meaning: primaryMeaning(d)?.meaning ?? "" }))
		.filter((p) => p.meaning);

	const items: ReviewItem[] = [];
	for (const { c, reason } of picked) {
		const d = byId.get(c.id);
		const pm = d && primaryMeaning(d);
		if (!d || !pm) continue;
		const cloze = findCloze(d);
		let activity: ReviewActivity =
			mode === "flashcards" ? "flashcard" : chooseActivity(c, reason, canMcq, Boolean(cloze));

		// Idioms get idiom-specific questions (except in plain flashcard mode)
		let idiomQ: ReturnType<typeof buildIdiomQuestion> = null;
		if (d.kind === "idiom" && mode !== "flashcards") {
			const target = { phrase: d.word, meaning: pm.meaning };
			const tiers = [savedIdioms.filter((p) => p.phrase !== d.word), CURATED_IDIOMS];
			// Try the chosen activity first, then the others (e.g. a two-word idiom may have no good blank)
			const first = chooseIdiomActivity();
			for (const a of [first, ...(["meaning-mcq", "word-mcq", "fill-blank"] as const).filter((x) => x !== first)]) {
				idiomQ = buildIdiomQuestion(target, a, tiers);
				if (idiomQ) break;
			}
			if (idiomQ) activity = idiomQ.activity;
			else activity = "flashcard";
		}

		let relationQ: { answer: string; options: string[] } | null = null;
		const kind = d.kind === "idiom" ? null : pickRelationKind(d);
		if (kind && (mode === "relations" || (mode === "smart" && Math.random() < RELATION_CHANCE))) {
			relationQ = buildRelationQuestion(d, kind, relationDistractors(d, details));
			if (relationQ) activity = kind;
		}
		if (mode === "relations" && !relationQ) {
			// Not enough distractors yet (tiny collection) — fall back to a regular question
			activity = canMcq ? "meaning-mcq" : "flashcard";
		}

		const item: ReviewItem = {
			wordId: d.id,
			word: d.word,
			pos: pm.pos,
			meaning: pm.meaning,
			activity,
			reason,
			kind: d.kind,
			example: cloze?.example ?? anyExample(d),
		};
		if (d.synonyms.length) item.synonyms = d.synonyms.slice(0, 6);
		if (d.antonyms.length) item.antonyms = d.antonyms.slice(0, 6);

		if (idiomQ) {
			if (idiomQ.options) item.options = idiomQ.options;
			if (idiomQ.cloze) {
				item.cloze = idiomQ.cloze;
				item.answerForm = idiomQ.answerForm;
			}
		} else if (relationQ) {
			item.answer = relationQ.answer;
			item.options = relationQ.options;
		} else if (activity === "meaning-mcq" || activity === "word-mcq") {
			// Prefer distractors with the same part of speech — makes guessing harder
			const others = shuffle(pool.filter((p) => p.id !== d.id && p.pm.meaning !== pm.meaning));
			others.sort((a, b) => Number(b.pm.pos === pm.pos) - Number(a.pm.pos === pm.pos));
			const wrong = others.slice(0, 3);
			item.options = shuffle(
				activity === "meaning-mcq"
					? [pm.meaning, ...wrong.map((w) => w.pm.meaning)]
					: [d.word, ...wrong.map((w) => w.word)],
			);
		} else if (activity === "fill-blank" && cloze) {
			item.cloze = cloze.cloze;
			item.answerForm = cloze.answerForm;
		}
		items.push(item);
	}
	return shuffle(items);
}

function utcDayStart(d: Date): Date {
	const x = new Date(d);
	x.setUTCHours(0, 0, 0, 0);
	return x;
}

export async function getReviewOverview(userId: string, now: Date = new Date()): Promise<ReviewOverview> {
	const base = { userId };
	const [totalWords, dueNow, newWords, mastered, struggling, weak, sessions] = await Promise.all([
		prisma.word.count({ where: base }),
		prisma.word.count({ where: { ...base, reviewCount: { gt: 0 }, reviewDueAt: { lte: now } } }),
		prisma.word.count({ where: { ...base, reviewCount: 0 } }),
		prisma.word.count({ where: { ...base, reviewInterval: { gte: MASTERED_INTERVAL } } }),
		prisma.word.count({
			where: { ...base, lapseCount: { gt: 0 }, reviewInterval: { lt: STRUGGLING_MAX_INTERVAL } },
		}),
		prisma.word.findMany({
			where: { ...base, lapseCount: { gt: 0 }, reviewInterval: { lt: STRUGGLING_MAX_INTERVAL } },
			orderBy: [{ lapseCount: "desc" }, { reviewEase: "asc" }],
			take: 6,
			select: { id: true, word: true, lapseCount: true, reviewCount: true, correctCount: true },
		}),
		prisma.reviewSession.findMany({
			where: { ...base, answeredCount: { gt: 0 }, startedAt: { gte: new Date(now.getTime() - 400 * 86_400_000) } },
			orderBy: { startedAt: "desc" },
			select: { startedAt: true, answeredCount: true, correctCount: true, completedAt: true },
		}),
	]);

	const countByDate = countByDateFromCreatedRows(sessions.map((s) => ({ createdAt: s.startedAt })));
	const today = utcDayStart(now);
	const reviewedToday = sessions
		.filter((s) => s.startedAt >= today)
		.reduce((sum, s) => sum + s.answeredCount, 0);
	const last = sessions[0];

	return {
		totalWords,
		dueNow,
		newWords,
		mastered,
		struggling,
		reviewStreak: currentStreak(countByDate, now),
		reviewedToday,
		lastSession: last
			? {
					answered: last.answeredCount,
					correct: last.correctCount,
					completedAt: last.completedAt?.toISOString() ?? null,
				}
			: null,
		needsPractice: weak.map((w) => ({
			id: w.id,
			word: w.word,
			lapses: w.lapseCount,
			accuracy: w.reviewCount ? Math.round((w.correctCount / w.reviewCount) * 100) : null,
		})),
	};
}
