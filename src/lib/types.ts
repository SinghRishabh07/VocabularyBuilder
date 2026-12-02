export interface DictDefinition {
    definition: string;
    example?: string;
    synonyms?: string[];
    antonyms?: string[];
}
export interface DictMeaning {
    partOfSpeech: string;
    definitions: DictDefinition[];
    synonyms?: string[];
    antonyms?: string[];
}
/** Which dictionary answered (kept so the UI can attribute definitions) */
export type DictSource = "dictionaryapi" | "datamuse" | "wiktionary";

export interface DictEntry {
    word: string;
    source?: DictSource;
    /** Lemma / standard spelling when `word` is an inflection or variant ("geese" → "goose") */
    baseForm?: string;
    phonetic?: string;
    phonetics?: { text?: string }[];
    meanings: DictMeaning[];
}

/** Synonyms / antonyms of a word (lowercase, deduplicated) */
export interface WordRelations {
    synonyms: string[];
    antonyms: string[];
}

export interface SearchWordResponse {
    status: "success" | "failed";
    statusCode: number;
    message: string | null;
    data: SearchResult | null;
    /** Not found, but a dictionary lists the input as a misspelling of this word */
    suggestion?: string;
}

export type SearchResult = {
    word: string;
    def?: string;
    allMeanings: { pos: string; definitions: string[]; examples?: string[] }[];
    synonyms?: string[];
    antonyms?: string[];
    source?: DictSource;
    baseForm?: string;
    /** "idiom" for idioms / set phrases */
    kind?: WordKind;
    /** When the search was a variant of an idiom ("pulling my leg"), what was typed */
    searchedAs?: string;
} | null;

/** Payload sent when adding a word to vocabulary */
export interface AddWordMeaningPayload {
    pos: string;
    definitions: string[];
    /** Dictionary / context example sentences (first one is stored) */
    examples?: string[];
    personalMeaning?: string;
    personalExample?: string;
}

// Payload sent to the function
export interface AddWordPayload {
    word: string;
    meanings: AddWordMeaningPayload[];
    /** Omit when unknown — the word is then enriched lazily later */
    synonyms?: string[];
    antonyms?: string[];
    /** Defaults to "word" */
    kind?: WordKind;
}

// export interface RecentWord {
//     word: string;
//     createdAt: Date;
//     meanings: string;
//     status: "success" | "failed";
//     message: string | null;
// }

/** Logged-in user exposed in layout data (safe for client) */
export type PublicUser = {
    id: string;
    email: string;
    name: string | null;
    image: string | null;
    /** ISO 8601 string */
    createdAt: string;
};

/** Vocabulary level display (driven by word count) */
export type VocabularyLevelInfo = {
    level: number;
    isMaxed: boolean;
    progressInLevel: number;
    wordsToNext: number;
};

export type ProfileStats = {
    totalWords: number;
    streakDays: number;
    weeklyProgressPercent: number;
    level: VocabularyLevelInfo;
    /** Words added in the last 7 days */
    weeklyWordsAdded: number;
    /** dailyWordGoal × 7 */
    weeklyTarget: number;
    dailyWordGoal: number;
    favoriteWords: number;
};

/** Stacked bar bucket for progress charts (words by part of speech) */
export type ProgressBarBucket = {
    label: string;
    periodStart: string;
    periodEnd: string;
    noun: number;
    verb: number;
    adjective: number;
    adverb: number;
    total: number;
};

export interface VocabularyWord {
    id: string;
    word: string;
    createdAt: Date;
    meanings: {
        id: string;
        dictionaryMeaning: string;
        type: MeaningType;
        personalMeaning: string | null;
        examples: {
            id: string;
            dictionaryExample: string | null;
            personalExample: string | null;
        }[];
    }[];
    isFavorite: boolean;
    kind: WordKind;
    synonyms: string[];
    antonyms: string[];
    /** false for words saved before synonyms/antonyms existed (not looked up yet) */
    relationsFetched: boolean;
}

export type PosKey = "noun" | "verb" | "adjective" | "adverb";

/** Stored meaning type: a part of speech, or "phrase" for sentence-level idioms/proverbs */
export type MeaningType = PosKey | "phrase";

export type WordKind = "word" | "idiom";

/** One vocabulary suggestion from the paragraph analyzer */
export interface AnalyzedWord {
    /** Dictionary base form — this is what gets saved */
    word: string;
    /** The form as it appeared in the paragraph */
    surface: string;
    pos: PosKey;
    /** Definition of the sense used in the paragraph */
    meaning: string;
    /** Plain-English explanation (AI engine only) */
    simple: string | null;
    /** Dictionary example sentence, if any */
    example: string | null;
    /** Sentence from the paragraph containing the word */
    sentence: string;
    occurrences: number;
}

export interface AnalyzeResponse {
    engine: "ai" | "dictionary";
    words: AnalyzedWord[];
    /** Words found in the text that are already in the user's vocabulary */
    skippedSaved: string[];
}

export interface SaveWordsResponse {
    created: { id: string; word: string }[];
    /** Words that were already in the collection (not duplicated) */
    skipped: string[];
    invalid: string[];
    /** Words that couldn't be saved because of an unexpected error (others still saved) */
    failed: string[];
}

// ── Revision ────────────────────────────────────────────────

export type ReviewGrade = "forgot" | "hard" | "good";

export type ReviewActivity =
    | "flashcard"
    | "meaning-mcq"
    | "word-mcq"
    | "fill-blank"
    | "synonym-mcq"
    | "antonym-mcq";

export interface ReviewItem {
    wordId: string;
    word: string;
    pos: MeaningType;
    kind?: WordKind;
    meaning: string;
    activity: ReviewActivity;
    /** MCQ options (meanings for meaning-mcq, words for word/synonym/antonym-mcq) incl. the answer */
    options?: string[];
    /** Correct option for synonym-mcq / antonym-mcq */
    answer?: string;
    /** Known relations, shown after answering so the relationship sticks */
    synonyms?: string[];
    antonyms?: string[];
    /** Sentence with the word replaced by "_____" (fill-blank) */
    cloze?: string;
    /** The exact form removed from the cloze sentence (e.g. "mitigating") */
    answerForm?: string;
    /** Example sentence to show after answering (any activity) */
    example?: string | null;
    /** Why this word was picked, for gentle UI hints */
    reason: "new" | "due" | "struggling" | "practice";
}

export interface ReviewOverview {
    totalWords: number;
    dueNow: number;
    newWords: number;
    struggling: number;
    mastered: number;
    reviewStreak: number;
    reviewedToday: number;
    lastSession: { answered: number; correct: number; completedAt: string | null } | null;
    needsPractice: { id: string; word: string; lapses: number; accuracy: number | null }[];
}

// ── Daily content ───────────────────────────────────────────

export interface DailyWordMeaning {
    pos: MeaningType;
    definitions: string[];
    examples: string[];
}

export interface DailyWordDetails extends WordRelations {
    phonetic: string | null;
    meanings: DailyWordMeaning[];
}

export interface DailyWordView extends DailyWordDetails {
    /** YYYY-MM-DD (UTC) */
    date: string;
    word: string;
    /** "offline" = bundled definition because the dictionary was unreachable */
    source: "dictionary" | "offline";
    /** The user already has this word in their collection */
    inCollection: boolean;
}

export type ArticleTopic =
    | "science-technology"
    | "history-culture"
    | "economics-business"
    | "international-affairs"
    | "psychology"
    | "environment"
    | "general";

export interface DailyArticleView {
    /** YYYY-MM-DD (UTC) */
    date: string;
    title: string;
    source: string;
    url: string;
    topic: ArticleTopic;
    description: string;
    /** ISO 8601 */
    publishedAt: string | null;
    imageUrl: string | null;
    readingMinutes: number | null;
    /** Vocabulary from the article, minus words the user already saved */
    words: AnalyzedWord[];
    skippedSaved: string[];
    engine: "ai" | "dictionary" | "none";
}

// ── Bulk lookup ─────────────────────────────────────────────

export interface BulkLookupItem extends DailyWordDetails {
    /** The word as typed (normalized) */
    query: string;
    /** Dictionary headword — this is what gets saved */
    word: string;
    inCollection: boolean;
    /** Lemma / standard spelling when the word is an inflection or variant */
    baseForm?: string;
    source?: DictSource;
}

export interface BulkLookupResponse {
    results: BulkLookupItem[];
    /** Not in any dictionary (misspelled / invalid) — skipped, never auto-corrected */
    notFound: string[];
    /** Known misspellings: input → the word a dictionary says was meant */
    suggestions?: Record<string, string>;
    /** Dictionary unreachable or rate-limited — can be retried */
    failed: string[];
}

// ── Idioms ──────────────────────────────────────────────────

export interface DailyIdiom {
    /** The idiom as it's saved, e.g. "break the ice" */
    phrase: string;
    meanings: { pos: MeaningType; definitions: string[] }[];
    examples: string[];
    /** "dictionary" = definitions from a dictionary; "curated" = bundled meaning (dictionary unavailable) */
    source: "dictionary" | "curated";
}

export interface DailyIdiomsView {
    /** YYYY-MM-DD (UTC) */
    date: string;
    idioms: (DailyIdiom & { inCollection: boolean })[];
}
