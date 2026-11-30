import { json } from "@sveltejs/kit";
import { DictionaryUnavailableError, entriesToSearchResult, lookupWordDetailed } from "$lib/server/dictionary";
import { getRelations } from "$lib/server/relations";
import { normalizeWord } from "$lib/server/words";
import type { SearchWordResponse } from "$lib/types";
import type { RequestHandler } from "./$types";

function reply(
	statusCode: number,
	message: string | null,
	data: SearchWordResponse["data"] = null,
	suggestion?: string,
) {
	const body: SearchWordResponse = {
		status: statusCode < 400 ? "success" : "failed",
		statusCode,
		message,
		data,
		...(suggestion ? { suggestion } : {}),
	};
	return json(body, { status: statusCode });
}

/**
 * Dictionary lookup for a word that is NOT yet in the user's collection:
 * meanings + examples (dictionaryapi.dev) and synonyms/antonyms
 * (dictionary + Datamuse), so the user can see everything before saving.
 */
export const GET: RequestHandler = async ({ url, locals, fetch }) => {
	if (!locals.user) return reply(401, "Unauthorized");

	const word = normalizeWord(url.searchParams.get("word"));
	if (!word) return reply(400, "Enter a single word to look up.");

	let lookup;
	try {
		lookup = await lookupWordDetailed(word, fetch);
	} catch (err) {
		if (!(err instanceof DictionaryUnavailableError)) console.error("GET /api/lookup:", err);
		return reply(502, "The dictionary is unavailable right now. Please try again shortly.");
	}
	const entries = lookup.entries;
	if (!entries) {
		return lookup.suggestion
			? reply(404, `“${word}” looks like a misspelling of “${lookup.suggestion}”.`, null, lookup.suggestion)
			: reply(404, "We couldn't find this word in any of our dictionaries. Please check the spelling.");
	}

	const result = entriesToSearchResult(entries);
	// Relations never fail the lookup — worst case the lists are empty
	const { synonyms, antonyms } = await getRelations(result.word, { entries, fetchFn: fetch });
	return reply(200, null, { ...result, synonyms, antonyms });
};
