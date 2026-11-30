import { json } from "@sveltejs/kit";
import { ArticleUnavailableError, ensureDailyArticle } from "$lib/server/articles";
import { cronAuthError } from "$lib/server/cronAuth";
import type { RequestHandler } from "./$types";

/**
 * Optional: pick today's article ahead of time so the first reader doesn't wait.
 * Schedule shortly after 00:00 UTC (e.g. `5 0 * * *`), with
 * `Authorization: Bearer <CRON_SECRET>`. Idempotent — safe to call repeatedly.
 */
const handler: RequestHandler = async ({ request, url }) => {
	const denied = cronAuthError(request, url, "daily article pre-warm");
	if (denied) return denied;
	try {
		const row = await ensureDailyArticle();
		return json({ ok: true, date: row.date, title: row.title, source: row.source, engine: row.engine });
	} catch (err) {
		const message = err instanceof ArticleUnavailableError ? err.message : "Failed to prepare today's article";
		if (!(err instanceof ArticleUnavailableError)) console.error("[cron] daily-article:", err);
		return json({ ok: false, error: message }, { status: 503 });
	}
};

export const GET = handler;
export const POST = handler;
