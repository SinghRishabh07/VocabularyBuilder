# VocabVault

A SvelteKit + Prisma (PostgreSQL) app for building and retaining vocabulary.

- **Lookup**: search a word (dictionaryapi.dev) and see its meanings, examples, synonyms and
  antonyms (dictionary + Datamuse) before saving it to your collection.
- **Bulk Lookup** (`/bulk-lookup`): paste a list of words, review meanings, examples, synonyms
  and antonyms for all of them, and save the ones you choose in one go.
- **Daily Idioms** (`/idioms`): five idioms and phrases a day, with meanings and examples.
  Lookup also accepts idioms ("break the ice", "no pain, no gain") and finds the dictionary form
  of variants ("pulling my leg" → "pull someone's leg"). Revise has an **Idioms & phrases** quiz.
- **Word of the Day** (`/word-of-the-day`): one new intermediate-to-advanced word per user per day.
- **Daily Article** (`/article`): one article a day from a reputable publication, with its
  advanced vocabulary highlighted and ready to save.
- **Analyze text** (`/analyze`): paste a paragraph; the app picks words worth learning,
  explains the sense used in context, and lets you save the ones you choose.
- **Revise** (`/revise`): spaced-repetition practice with flashcards, multiple choice
  (word → meaning, meaning → word, synonyms, antonyms) and fill-in-the-blank.
- **Progress**: streaks, goals, heatmap, level-ups.
- **Email** (Resend): welcome email on sign-up, "streak at risk" reminder via cron.

## Setup

```sh
npm install
cp .env.example .env        # fill in the values
npx prisma migrate deploy   # apply database migrations
npm run dev
```

See [.env.example](.env.example) for every environment variable.

## Paragraph analyzer

`POST /api/analyze` → [src/lib/server/analyzer/](src/lib/server/analyzer/)

- **Dictionary engine** (default, no key needed): filters basic words and transparent
  derivations, groups inflections, ranks by learning value, verifies with the dictionary,
  then picks the sense that fits the sentence (part-of-speech cues + rarity-weighted
  gloss overlap).
- **AI engine** (when `ANTHROPIC_API_KEY` is set): Claude selects the words and writes
  context-specific meanings. Falls back to the dictionary engine on any error.

Words already in the user's collection are never suggested. Saving goes through the same
`POST /api/words` path as Lookup (batch form: `{ words: [...] }`), which skips duplicates.

## Dictionary lookup

All features share one lookup ([src/lib/server/dictionary.ts](src/lib/server/dictionary.ts),
sources in [dictionarySources.ts](src/lib/server/dictionarySources.ts)). No API keys needed.

1. **dictionaryapi.dev** (primary): richest entries — examples, phonetics, synonyms.
2. **Datamuse** (`md=d`, WordNet + Wiktionary glosses): broad coverage of rare words and
   neologisms; also reports the lemma of inflected forms.
3. **Wiktionary REST** (last resort, interactive lookups only — it rate-limits quickly).

- A word is "not found" only when every source that answered said so. If sources are unreachable
  or rate-limited, callers get `DictionaryUnavailableError` ("try again"), never "not a word".
- Entries labelled "misspelling of X" are rejected and X is offered as a suggestion; nothing is
  auto-corrected. Encyclopedic/markup glosses are filtered out; duplicate definitions removed.
- Inflections and spelling variants keep the searched word and expose `baseForm`
  (ran → run, geese → goose, colour → color); pointer-only entries ("plural of goose") are
  resolved to the base word's definitions.
- Cache (in memory, shared by every feature): found 24 h, not found 2 h, errors never cached;
  concurrent lookups of the same word share one request.

## Idioms & phrases

Idioms are stored as vocabulary entries with `Word.kind = "idiom"`; sentence-level idioms and
proverbs use the `phrase` meaning type (others keep their function: "break the ice" = verb).

- **Lookup**: the dictionary chain handles idioms as typed. If nothing matches a multi-word query,
  Wiktionary's search API looks for the dictionary form, accepted only when its key words match
  the query's exactly (filler words like "the", "my", "someone's" and inflections ignored) —
  [src/lib/server/idioms/search.ts](src/lib/server/idioms/search.ts).
- **Daily Idioms** (`GET /api/daily/idioms`, `DailyIdioms` table): five per user per UTC day from a
  curated pool ([idioms/pool.ts](src/lib/server/idioms/pool.ts)), never repeated or already saved;
  definitions from the dictionaries (curated meaning as fallback); after the pool, more are
  discovered from Wiktionary's "English idioms" category.
- **Quiz**: Revise → "Idioms & phrases" (and idioms inside Smart mix): idiom → meaning,
  meaning → idiom, and "complete the idiom". Wrong options are other idioms (the user's own first,
  then the curated pool), so it works even with one saved idiom.

## Synonyms & antonyms

Stored on `Word` (`synonyms`, `antonyms`, `relationsFetchedAt`) — see
[src/lib/server/relations.ts](src/lib/server/relations.ts).

- Sources: dictionaryapi.dev relations first, topped up from [Datamuse](https://www.datamuse.com/api/)
  (free, no key) when sparse. Upstream failures never break a lookup or save.
- `GET /api/lookup?word=` returns the dictionary entry + relations (Lookup calls this instead of
  hitting dictionaryapi.dev from the browser). `POST /api/words` accepts optional
  `synonyms` / `antonyms` arrays; `PATCH /api/words/[id]` can edit them.
- Words saved before this feature (or via the analyzer) have `relationsFetchedAt = null` and are
  enriched lazily: when opened on the Vocabulary page (`POST /api/words/[id]/relations`) or when
  picked for a revision session (time-boxed to 3 s).

## Bulk Lookup

`POST /api/lookup/bulk` with `{ words: string[] }` (max 20 per request) →
[src/lib/server/bulkLookup.ts](src/lib/server/bulkLookup.ts)

- Input is parsed by [src/lib/bulkWords.ts](src/lib/bulkWords.ts) (shared by page and API): split on
  new lines, commas, spaces; list numbering/quotes stripped; lowercased; de-duplicated; up to 200
  words per run.
- Words not in the dictionary are skipped (never auto-corrected). Network/rate-limit failures are
  reported separately and can be retried from the page.
- Lookups run 4 at a time per request and reuse the dictionary client's cache and 429 retry; the
  page sends 20-word chunks sequentially (with a progress bar and Stop) and remembers results for
  the session so resubmitting doesn't refetch. A per-user budget (600 words / 10 min) protects the
  free dictionary API.
- Saving reuses `POST /api/words` in batches of 30. Existing words are skipped, and a word that
  fails to save is reported without blocking the rest (`failed` in the response).

## Navigation

Defined once in [src/lib/navigation.ts](src/lib/navigation.ts). Primary: Home, Collection, Revise
(plus "Add Word" on the mobile bar). Everything else is under **More**: a dropdown on desktop, a
bottom sheet on mobile, grouped into Daily / Build vocabulary / You. The More button is highlighted
when the current page lives inside it.

## Word of the Day

[src/lib/server/dailyWord/](src/lib/server/dailyWord/) — `GET /api/daily/word`

- Candidates come from a curated pool of useful advanced words, shuffled per user per UTC day;
  words the user saved or was already shown are skipped. When the pool runs out, related words
  are discovered via Datamuse (frequency-filtered).
- The chosen word's full entry is stored in `DailyWord` (unique per user + day), so it stays the
  same all day. If the dictionary is down, the pool's short definition is shown and upgraded to the
  full entry on a later visit.

## Daily Article

[src/lib/server/articles/](src/lib/server/articles/) — `GET /api/daily/article`

- Sources (public RSS/Atom, no keys): Aeon, Psyche, Quanta, Knowable, The Conversation,
  Smithsonian, Scientific American, BBC News (science, business, world). Edit
  [sources.ts](src/lib/server/articles/sources.ts) to change them. Fallback: Wikipedia's
  "Today's featured article".
- Ranking: source quality, vocabulary richness, freshness, topic rotation; previously used URLs
  are excluded (`DailyArticle.url` is unique). One global article per UTC day.
- Vocabulary is extracted once with the paragraph analyzer's engine (AI when
  `ANTHROPIC_API_KEY` is set; otherwise the dictionary engine plus a Datamuse word-frequency
  filter) and filtered per user so saved words are never suggested.
- The first request of the day builds the article (a few seconds). To avoid that wait, call the
  optional pre-warm cron shortly after 00:00 UTC:

```sh
curl -H "Authorization: Bearer $CRON_SECRET" https://your-app/api/cron/daily-article
```

## Revision

Scheduling is a simplified SM-2 ([src/lib/server/srs.ts](src/lib/server/srs.ts)), with
fields stored on `Word` (`reviewDueAt`, `reviewInterval`, `reviewEase`, counts). Each
answer is persisted immediately (`POST /api/review/answer`, idempotent per session+word).
Sessions draw from: due words (most overdue / most missed first), then a few new words
(most recent first), then extra practice on the weakest words.

Modes: **Smart mix** (mixed activities, ~30% synonym/antonym questions for words that have
relations), **Flashcards**, and **Synonyms & antonyms** (relation questions only). Wrong options
avoid the word's own relations and any saved word close in meaning, except one deliberate trap
(an antonym in a synonym question, and vice versa).

## Streak reminder cron

Call once per hour between 18:00 and 23:00 UTC:

```sh
curl -H "Authorization: Bearer $CRON_SECRET" https://your-app/api/cron/streak-risk
```

At most one reminder per user per UTC day (atomic claim + Resend idempotency key).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run check` | Type-check (svelte-check) |
| `npm test` | Unit/API tests (Vitest; in-memory DB and mocked network — no setup needed) |
| `npm run test:watch` | Tests in watch mode |
| `npm run build` | Production build (adapter-node) |
| `node build` | Run the production build |
