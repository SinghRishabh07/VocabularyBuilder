import { json } from "@sveltejs/kit";
import { DailyIdiomsUnavailableError, getDailyIdioms } from "$lib/server/idioms/daily";
import type { RequestHandler } from "./$types";

/** Today's five idioms for the current user (picked and persisted on first request). */
export const GET: RequestHandler = async ({ locals, fetch }) => {
	if (!locals.user) {
		return json({ error: "Unauthorized" }, { status: 401 });
	}
	try {
		const view = await getDailyIdioms(locals.user.id, { fetchFn: fetch });
		return json(view, { headers: { "Cache-Control": "private, no-store" } });
	} catch (err) {
		if (err instanceof DailyIdiomsUnavailableError) {
			return json({ error: err.message }, { status: 503 });
		}
		console.error("GET /api/daily/idioms:", err);
		return json({ error: "Couldn't load today's idioms. Please try again." }, { status: 500 });
	}
};
