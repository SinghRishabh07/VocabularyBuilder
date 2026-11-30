import { json } from "@sveltejs/kit";
import { ArticleUnavailableError, getDailyArticle } from "$lib/server/articles";
import type { RequestHandler } from "./$types";

/**
 * Today's article with vocabulary the user hasn't saved yet. The first request
 * of the day picks and stores the article (can take a few seconds).
 */
export const GET: RequestHandler = async ({ locals, fetch }) => {
	if (!locals.user) {
		return json({ error: "Unauthorized" }, { status: 401 });
	}
	try {
		const article = await getDailyArticle(locals.user.id, { fetchFn: fetch });
		return json(article, { headers: { "Cache-Control": "private, no-store" } });
	} catch (err) {
		if (err instanceof ArticleUnavailableError) {
			return json({ error: err.message }, { status: 503 });
		}
		console.error("GET /api/daily/article:", err);
		return json({ error: "Couldn't load today's article. Please try again." }, { status: 500 });
	}
};
