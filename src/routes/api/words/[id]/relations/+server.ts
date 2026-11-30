import { json } from "@sveltejs/kit";
import { prisma } from "$lib/prisma";
import { ensureWordRelations } from "$lib/server/relations";
import type { RequestHandler } from "./$types";

/**
 * Look up synonyms/antonyms for a saved word that doesn't have them yet
 * (saved before this feature, or via the paragraph analyzer). Idempotent:
 * already-enriched words are returned as stored.
 */
export const POST: RequestHandler = async ({ params, locals, fetch }) => {
	if (!locals.user) {
		return json({ error: "Unauthorized" }, { status: 401 });
	}
	try {
		await ensureWordRelations(locals.user.id, [params.id], { fetchFn: fetch, limit: 1 });
		const word = await prisma.word.findFirst({
			where: { id: params.id, userId: locals.user.id },
			select: { id: true, synonyms: true, antonyms: true, relationsFetchedAt: true },
		});
		if (!word) return json({ error: "Word not found" }, { status: 404 });
		return json({
			id: word.id,
			synonyms: word.synonyms,
			antonyms: word.antonyms,
			relationsFetched: word.relationsFetchedAt !== null,
		});
	} catch (err) {
		console.error("POST /api/words/[id]/relations:", err);
		return json({ error: "Couldn't load synonyms and antonyms" }, { status: 500 });
	}
};
