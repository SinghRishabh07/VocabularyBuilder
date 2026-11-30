import { json } from "@sveltejs/kit";
import { DailyWordUnavailableError, getDailyWord } from "$lib/server/dailyWord";
import type { RequestHandler } from "./$types";

/** Today's Word of the Day for the current user (picked and persisted on first request). */
export const GET: RequestHandler = async ({ locals, fetch }) => {
	if (!locals.user) {
		return json({ error: "Unauthorized" }, { status: 401 });
	}
	try {
		const word = await getDailyWord(locals.user.id, { fetchFn: fetch });
		return json(word, { headers: { "Cache-Control": "private, no-store" } });
	} catch (err) {
		if (err instanceof DailyWordUnavailableError) {
			return json({ error: err.message }, { status: 503 });
		}
		console.error("GET /api/daily/word:", err);
		return json({ error: "Couldn't load today's word. Please try again." }, { status: 500 });
	}
};
