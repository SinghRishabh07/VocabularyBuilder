# VocabVault — context for AI assistants

A personal vocabulary-learning web app (PWA). Users sign in with Google, look up and save
words/idioms, get daily content (Word of the Day, 5 Daily Idioms, a Daily Article), and revise
with spaced repetition. This file is the fast path to understanding the repo; README.md has the
user-facing feature docs.

## Stack & commands

- **SvelteKit 2 + Svelte 5 (runes: `$state`, `$derived`, `$effect`, `$props`)**, TypeScript strict,
  Tailwind CSS v4, `@lucide/svelte` icons, `svelte-sonner` toasts, `adapter-node`, `@vite-pwa/sveltekit`.
- **Prisma 7** (`prisma-client` generator → `generated/prisma`, PostgreSQL via `@prisma/adapter-pg`).
  Client singleton: `src/lib/prisma.ts`. Config: `prisma.config.ts` (loads `.env`).
- **Vitest 3** (`vitest.config.ts`, separate from `vite.config.ts` so the PWA plugin doesn't run in tests).
- Optional AI: `@anthropic-ai/sdk` (model `claude-opus-5-5`) for the text analyzer when `ANTHROPIC_API_KEY` is set.

```sh
npm run dev                 # dev server
npm run check               # svelte-check (must stay at 0 errors / 0 warnings)
npm test                    # vitest run — no DB or network needed
npm run build && node build # production build/run (PORT, ORIGIN, DATABASE_URL env)
npx prisma migrate deploy   # apply migrations
npx prisma generate         # regenerate client after schema edits
```

Env vars (see `.env.example`): `DATABASE_URL`, `GOOGLE_CLIENT_ID/SECRET`, `RESEND_API_KEY`,
`RESEND_FROM`, `CRON_SECRET`, optional `ANTHROPIC_API_KEY`. No keys are needed for any
dictionary/feed source.

## Working agreements (learned from the owner)

- **The `.env` `DATABASE_URL` points at a real remote database.** Never run migrations or write
  to it without asking. For end-to-end checks, spin up a throwaway local Postgres
  (`/usr/lib/postgresql/14/bin/initdb` + `pg_ctl` on another port, in the scratchpad) and run
  `node build` against it. Don't move/rename files in `prisma/migrations` to stage migrations.
- After any schema change the owner must run `npx prisma migrate deploy`; a missing migration
  shows up as `The column (not available) does not exist`. Always tell them.
- Migrations are written to match `npx prisma migrate diff --from-schema <old> --to-schema prisma/schema.prisma --script`
  exactly (verify with a diff). Keep them additive/backward compatible.
- Don't commit or push unless asked (the owner commits themselves).
- Follow existing conventions, reuse components/services, keep UI mobile-first and consistent,
  handle loading/empty/error states. Never invent definitions; never auto-correct misspellings.
- Verify claims: run `npm run check` + `npm test`; for external-API behaviour, do a live smoke
  test in a temporary `src/zz_*.test.ts` file (in-memory DB via `src/test/fakeDb.ts`) and delete it after.
- "Days" are **UTC calendar days** everywhere (streaks, daily content). Owner is in IST (+5:30).

## Repo map

```
prisma/schema.prisma            data model (see below); migrations in prisma/migrations/
src/hooks.server.ts             session auth; PROTECTED_PREFIXES / PROTECTED_API_PREFIXES (add new routes here!)
src/lib/types.ts                ALL shared types (client + server)
src/lib/navigation.ts           single nav config: PRIMARY_NAV + MORE_NAV groups + activeNavItem()
src/lib/phrases.ts              idiom helpers: toMeaningType, isMultiWord, isPhraseLabel, PHRASE_FILLER
src/lib/bulkWords.ts            word-list parser for Bulk Lookup (shared client/server)
src/lib/bulkLookupClient.ts     browser orchestration for Bulk Lookup (chunking, cache, save batches)
src/lib/articleTopics.ts        topic labels (client-safe)
src/lib/components/             AppBottomNav, NavMoreMenu, ReviewQuestion, SuggestedWords,
                                WordRelations, EditWordModal, DeleteModal, RecentWordRow
src/lib/server/
  dictionary.ts                 THE lookup: lookupWord / lookupWordDetailed (multi-source chain,
                                cache, inflight dedupe, lemma/variant resolution), entriesToSearchResult,
                                entriesToDetails, detectKind, DictionaryUnavailableError
  dictionarySources.ts          source adapters: dictionaryapi.dev, Datamuse, Wiktionary REST;
                                misspelling/pointer ("plural of X") detection, definition cleaning
  relations.ts                  synonyms/antonyms (dictionary + Datamuse), ensureWordRelations (lazy
                                enrichment), fetchWordFrequency, cleanRelations
  words.ts                      saveWordsForUser — the ONLY path that creates Word rows; normalizeWord
  review.ts / srs.ts            revision sessions (SM-2-ish scheduling), question builders
  dailyWord/{index,pool}.ts     Word of the Day (per user/day) + curated 240-word pool
  idioms/{daily,pool,search}.ts Daily Idioms (5/user/day, 132-idiom pool), idiom variant search
  articles/{index,feed,sources}.ts  Daily Article (global/day) from RSS feeds
  analyzer/                     paragraph → vocabulary (heuristic dictionary engine or AI engine);
                                extractVocabulary() is reused by Daily Article
  bulkLookup.ts                 server side of Bulk Lookup
  daily.ts                      utcDayKey, seededShuffle/hashString, fetchWithTimeout, isUniqueViolation
  async.ts (mapLimit), html.ts (htmlToText), cronAuth.ts, progressStats.ts, email.ts, auth.ts
src/routes/                     pages: dashboard (Lookup), vocabulary, revise, word-of-the-day, idioms,
                                article, bulk-lookup, analyze, progress, profile, about; api/* (below)
src/test/fakeDb.ts              in-memory Prisma fake + fakeFetch/jsonResponse helpers for tests
```

## Data model (Prisma)

- `User` → `Session`, `Word`, `ReviewSession`, `DailyWord`, `DailyIdioms` (all cascade on delete).
- `Word`: `word` (normalized lowercase; unique per user), `kind` (`word` | `idiom`),
  `isFavorite`, `synonyms[]`, `antonyms[]`, `relationsFetchedAt` (null = not looked up yet →
  enriched lazily), SRS fields (`reviewEase`, `reviewInterval`, `reviewDueAt`, counts).
- `Meaning` (`type`: enum `PartOfSpeech` = noun|verb|adjective|adverb|**phrase**, `dictionaryMeaning`,
  `personalMeaning`) → `Example` (`dictionaryExample`, `personalExample`). Save path stores the
  first definition and first example per meaning.
- `ReviewSession`: per-session tallies; answers idempotent via `answeredWordIds`.
- `DailyWord` (unique userId+date, `details` JSON, `source` dictionary|offline).
- `DailyIdioms` (unique userId+date, `items` JSON = DailyIdiom[]).
- `DailyArticle` (unique `date` and unique canonical `url`; `words` JSON; `engine` ai|dictionary|none).
- TS types: `PosKey` = the 4 parts of speech; `MeaningType` = PosKey | "phrase"; `WordKind`.

## Key flows

**Dictionary lookup** (`lookupWordDetailed`): normalize → cache (found 24h, not-found 2h, errors
never cached) → sources in order **dictionaryapi.dev → Datamuse (`md=d`) → Wiktionary REST**
(Wiktionary skipped when `{ thorough: false }`, used by the text analyzer). "Not found" only if
every answering source said so; all sources erroring → `DictionaryUnavailableError` (UI says
"unavailable", never "not a word"). Entries labelled "Misspelling of X" → not found +
`suggestion`. Pointer-only entries ("plural of goose", "simple past of spill the beans") resolve
to the base's definitions and set `baseForm`; irregular forms use `IRREGULAR` from
`analyzer/text.ts`. Entries carry `source`. Every feature uses this one function and its cache.

**Lookup box** (`dashboard`): `/api/search` (already saved?) → `/api/lookup` (dictionary +
relations; for multi-word queries not found as typed, `idioms/search.findIdiom` uses the
Wiktionary search API and accepts a title only if its key words match exactly, ignoring filler
words/inflections) → result card with idiom badge, base form, source, synonyms/antonyms →
`POST /api/words`. `?q=word` on /dashboard runs a lookup; `?focus=search` focuses the box.

**Saving**: always `POST /api/words` → `saveWordsForUser` (single `{word, meanings, synonyms?,
antonyms?, kind?}` or batch `{words: [...]}`, max 30). Skips duplicates (`skipped`), reports
per-word failures (`failed`) without aborting the batch, records pending level-up.
`synonyms/antonyms` present (even empty) ⇒ `relationsFetchedAt = now`.

**Revise** (`/api/review/session`, modes `smart | flashcards | relations | idioms`): `buildSession`
picks due → new → weakest words; activities flashcard / meaning-mcq / word-mcq / fill-blank /
synonym-mcq / antonym-mcq. Relation questions use `relationDistractors` (skips saved words close in
meaning; one deliberate trap). Idioms get `buildIdiomQuestion` (idiom↔meaning MCQs, "complete the
idiom" blanks via `idiomBlank`) with distractors from saved idioms, then the curated idiom pool.
Answers: `/api/review/answer` (SRS update, idempotent). UI: `ReviewQuestion.svelte`.

**Daily content** (all persisted on first request of the UTC day, inflight-deduped, P2002-safe):
- Word of the Day: seeded shuffle of the pool per user/day, excluding saved + previously shown;
  Datamuse discovery when pool runs low; offline fallback = pool definition, upgraded later.
- Daily Idioms: same pattern, 5/day; curated example always shown; dictionary definitions
  preferred; discovery from Wiktionary "Category:English idioms" after the pool.
- Daily Article: one global article/day from RSS (Aeon, Psyche, Quanta, Knowable, The
  Conversation, Smithsonian, SciAm, BBC); ranked by source weight, vocabulary richness,
  freshness, topic rotation; never reuses a URL; Wikipedia featured-article fallback; vocabulary
  via `extractVocabulary` (+ Datamuse frequency filter ≤ 8/million for the dictionary engine),
  filtered per user. Optional pre-warm: `GET /api/cron/daily-article` (Bearer `CRON_SECRET`).

**Bulk Lookup**: page parses the list (`parseWordList`), sends 20-word chunks to
`POST /api/lookup/bulk` (4 concurrent lookups, per-user budget 600 words/10 min), shows
expandable cards, saves selected via batched `POST /api/words`.

**Navigation**: desktop header = PRIMARY_NAV (Home, Collection, Revise) + `NavMoreMenu` dropdown;
mobile = `AppBottomNav` (Home, Collection, Add Word, Revise, More sheet). Add new pages to
`MORE_NAV` in `navigation.ts` (and `navigation.test.ts`) and to `hooks.server.ts` protection.

## API routes (all JSON; auth via `session` cookie unless noted)

| Route | Purpose |
|---|---|
| `GET /api/search?word=` | is it already in the user's collection (returns saved data) |
| `GET /api/lookup?word=` | dictionary + relations for words/idioms (404 w/ `suggestion`, 502 unavailable) |
| `POST /api/lookup/bulk` | `{ words: string[] }` ≤ 20 → `{ results, notFound, suggestions?, failed, invalid }` |
| `POST /api/words` | save (single or batch) |
| `PATCH/DELETE /api/words/[id]` | edit meanings/favorite/synonyms/antonyms, delete |
| `POST /api/words/[id]/relations` | lazily fetch synonyms/antonyms for an older word |
| `GET /api/daily/word` · `/api/daily/idioms` · `/api/daily/article` | daily content (503 when unavailable) |
| `POST /api/review/session`, `/api/review/answer`, `/api/review/session/[id]/complete` | revision |
| `POST /api/analyze` | paragraph analyzer (rate-limited) |
| `GET/POST /api/cron/streak-risk`, `/api/cron/daily-article` | cron jobs (`cronAuthError`, CRON_SECRET) |
| `/api/auth/google`, `/callback`, `/api/auth/logout` | Google OAuth / sign-out (POST) |

## External services (all free, keyless) & their quirks

- **dictionaryapi.dev**: rich but misses ~19% of rare words; rate-limits bursts with 429 (one
  600 ms retry, then fall through to the next source).
- **Datamuse** (`api.datamuse.com`): broad WordNet/Wiktionary glosses (`md=d`, "pos\tdef"),
  relations (`rel_syn`/`rel_ant`), frequency (`md=f`), `defHeadword` lemma. Uppercase POS tags are
  encyclopedic junk — dropped. Returns homographs for irregular forms (handled).
- **Wiktionary**: REST `page/definition/{title}` (HTML defs, `form-of-definition`, leaked CSS),
  search + categorymembers via `w/api.php`. Rate-limits aggressively → sequential calls only,
  send a User-Agent. Lists misspellings as entries (rejected).
- RSS feeds + `api.wikimedia.org` featured feed for articles. Google search is deliberately NOT used.

## Testing conventions

- Tests live next to code (`*.test.ts`); `vi.mock("$lib/prisma", () => ({ prisma: db }))` with
  `db` from `createFakeDb()` inside `await vi.hoisted(async () => …)`. The fake supports the
  queries used (where: equality/in/isEmpty/has/OR/compound keys; unique constraints throw P2002;
  `select` is ignored). Add new models/defaults to `src/test/fakeDb.ts`.
- Network: pass a `fakeFetch([[pattern, handler], …])` as `fetchFn` (unmatched URL = network error).
  Most services accept `fetchFn`/`now` for testability. Module caches: call
  `_clearDictionaryCache()`, `_clearIdiomSearchCache()`, `_resetArticleState()` in `beforeEach`.
- Use fixed dates relative to the test's own `now` — never mix with the real clock.
- To partially mock a module keep real exports: `vi.mock(path, async (orig) => ({ ...(await orig()), fn }))`.

## UI conventions

- Dark theme via CSS vars `--surface-0/1/2` and Tailwind `brand` colors (`app.css`); cards are
  `rounded-2xl border border-white/[0.08] bg-[var(--surface-1)]`; chips `rounded-full`; idiom badge
  amber; synonyms brand / antonyms amber (`WordRelations`).
- Mobile first: bottom nav height is accounted for with `pb-[calc(4.25rem+env(safe-area-inset-bottom))]`;
  sticky action bars use `bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-4`.
- Client pages fetch daily content in `onMount` with skeleton/error/retry states.
- Idioms display with `first-letter:uppercase` (not `capitalize`).

## Known limitations / ideas not done

- Dictionary cache is in-memory (lost on restart); a DB-backed cache would need a migration.
- Phrase-only idioms (`type = phrase`) are excluded from the part-of-speech bars on /progress.
- Article word quality without `ANTHROPIC_API_KEY` is decent, not great.
- Wiktionary search can't find every idiom variant (e.g. "the ball is in my court").
- The `/about` page text predates the newer features.
