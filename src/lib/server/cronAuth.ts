import { timingSafeEqual } from "node:crypto";
import { env } from "$env/dynamic/private";
import { json } from "@sveltejs/kit";

function secretMatches(given: string | null, expected: string): boolean {
	if (!given) return false;
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Shared guard for /api/cron/* endpoints: `Authorization: Bearer <CRON_SECRET>`
 * (preferred) or `?key=<CRON_SECRET>`. Returns an error response, or null when
 * the caller is authorized.
 */
export function cronAuthError(request: Request, url: URL, job: string): Response | null {
	const expected = env.CRON_SECRET?.trim();
	if (!expected) {
		console.error(`[cron] CRON_SECRET is not set — ${job} is disabled`);
		return json({ error: "Server misconfigured: CRON_SECRET is not set" }, { status: 500 });
	}
	const auth = request.headers.get("authorization");
	const bearer = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null;
	if (!secretMatches(bearer || url.searchParams.get("key"), expected)) {
		return json({ error: "Unauthorized" }, { status: 401 });
	}
	return null;
}
