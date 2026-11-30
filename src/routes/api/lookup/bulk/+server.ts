import { json } from "@sveltejs/kit";
import { BULK_CHUNK_SIZE, parseWordList } from "$lib/bulkWords";
import { bulkLookup } from "$lib/server/bulkLookup";
import type { RequestHandler } from "./$types";

/** Per-user word budget (in-memory; fine for a single Node instance) — protects the free dictionary API. */
const WINDOW_MS = 10 * 60 * 1000;
const MAX_WORDS_PER_WINDOW = 600;
const usage = new Map<string, { at: number; n: number }[]>();

function overBudget(userId: string, n: number): boolean {
	const now = Date.now();
	const recent = (usage.get(userId) ?? []).filter((u) => now - u.at < WINDOW_MS);
	const used = recent.reduce((sum, u) => sum + u.n, 0);
	if (used + n > MAX_WORDS_PER_WINDOW) {
		usage.set(userId, recent);
		return true;
	}
	recent.push({ at: now, n });
	usage.set(userId, recent);
	return false;
}

/**
 * Look up a batch of words: `{ words: string[] }` (at most BULK_CHUNK_SIZE).
 * The page splits long lists into chunks so it can show progress.
 * Response: `{ results, notFound, failed, invalid }` — unknown words are
 * skipped (never auto-corrected); `failed` ones can be retried.
 */
export const POST: RequestHandler = async ({ request, locals, fetch }) => {
	if (!locals.user) {
		return json({ error: "Unauthorized" }, { status: 401 });
	}

	let body: { words?: unknown };
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return json({ error: "Invalid JSON" }, { status: 400 });
	}
	if (!Array.isArray(body.words) || !body.words.every((w) => typeof w === "string")) {
		return json({ error: "Send { words: string[] }" }, { status: 400 });
	}

	// Re-validate server-side: same normalization and de-duplication as the page
	const parsed = parseWordList((body.words as string[]).join("\n"), Number.POSITIVE_INFINITY);
	if (parsed.words.length > BULK_CHUNK_SIZE) {
		return json({ error: `Send at most ${BULK_CHUNK_SIZE} words per request` }, { status: 400 });
	}
	if (!parsed.words.length) {
		return json({ results: [], notFound: [], failed: [], invalid: parsed.invalid });
	}
	if (overBudget(locals.user.id, parsed.words.length)) {
		return json(
			{ error: "You've looked up a lot of words — take a short break and try again in a few minutes." },
			{ status: 429 },
		);
	}

	try {
		const result = await bulkLookup(locals.user.id, parsed.words, { fetchFn: fetch });
		return json({ ...result, invalid: parsed.invalid });
	} catch (err) {
		console.error("POST /api/lookup/bulk:", err);
		return json({ error: "Couldn't look up these words. Please try again." }, { status: 500 });
	}
};
