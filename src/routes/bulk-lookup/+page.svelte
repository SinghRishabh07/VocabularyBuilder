<script lang="ts">
    import { browser } from "$app/environment";
    import { invalidateAll } from "$app/navigation";
    import {
        ListChecks,
        Loader,
        Check,
        ChevronDown,
        BookOpen,
        Plus,
        Brain,
        CircleAlert,
        RotateCcw,
        Square,
        X,
    } from "@lucide/svelte";
    import { toast } from "svelte-sonner";
    import WordRelations from "$lib/components/WordRelations.svelte";
    import { MAX_BULK_WORDS, parseWordList } from "$lib/bulkWords";
    import { runBulkLookup, saveInBatches, type LookupCacheEntry } from "$lib/bulkLookupClient";
    import type { BulkLookupItem } from "$lib/types";

    const DRAFT_KEY = "vocab-bulk-draft";
    const SAMPLE = "ubiquitous, ephemeral, pragmatic\nlaconic\nserendipity   meticulous\nrecieve, benevolent";

    let text = $state("");
    let running = $state(false);
    let cancelRequested = false;
    let progress = $state({ done: 0, total: 0 });
    let results = $state<BulkLookupItem[]>([]);
    let notFound = $state<string[]>([]);
    /** Known misspellings reported by a dictionary: input → intended word */
    let suggestions = $state<Record<string, string>>({});
    let failed = $state<string[]>([]);
    let runError = $state("");
    let hasRun = $state(false);
    let selected = $state<Set<string>>(new Set());
    let expanded = $state<Set<string>>(new Set());
    let saving = $state(false);
    /** Per-page cache: words already looked up aren't fetched again on resubmit */
    const cache = new Map<string, LookupCacheEntry>();

    let parsed = $derived(parseWordList(text));
    let selectable = $derived(results.filter((r) => !r.inCollection));
    let selectedCount = $derived(selectable.filter((r) => selected.has(r.word)).length);
    let allSelected = $derived(selectable.length > 0 && selectedCount === selectable.length);
    let savedCount = $derived(results.length - selectable.length);
    let pct = $derived(progress.total ? Math.round((progress.done / progress.total) * 100) : 0);

    $effect(() => {
        if (!browser) return;
        try {
            const draft = sessionStorage.getItem(DRAFT_KEY);
            if (draft) text = draft;
        } catch {
            /* storage unavailable */
        }
    });

    function persistDraft() {
        if (!browser) return;
        try {
            sessionStorage.setItem(DRAFT_KEY, text);
        } catch {
            /* ignore */
        }
    }

    /** `retry`: re-fetch only previously failed words and merge them into the current results */
    async function lookup(words: string[], retry = false) {
        if (running || !words.length) return;
        running = true;
        cancelRequested = false;
        runError = "";
        progress = { done: 0, total: words.length };
        try {
            const r = await runBulkLookup(words, {
                cache,
                onProgress: (done, total) => (progress = { done, total }),
                isCancelled: () => cancelRequested,
            });
            const merged = retry
                ? [...results, ...r.results.filter((x) => !results.some((y) => y.word === x.word))]
                : r.results;
            results = merged;
            notFound = retry ? [...new Set([...notFound, ...r.notFound])] : r.notFound;
            suggestions = retry ? { ...suggestions, ...r.suggestions } : r.suggestions;
            failed = r.failed;
            runError = r.error ?? "";
            selected = new Set(merged.filter((x) => !x.inCollection).map((x) => x.word));
            hasRun = true;
            if (r.cancelled) toast.info("Lookup stopped", { description: "Showing the words fetched so far." });
        } finally {
            running = false;
        }
    }

    function toggle(word: string) {
        const next = new Set(selected);
        if (next.has(word)) next.delete(word);
        else next.add(word);
        selected = next;
    }

    function toggleAll() {
        selected = allSelected ? new Set() : new Set(selectable.map((r) => r.word));
    }

    function toggleExpand(word: string) {
        const next = new Set(expanded);
        if (next.has(word)) next.delete(word);
        else next.add(word);
        expanded = next;
    }

    async function save() {
        const items = selectable.filter((r) => selected.has(r.word));
        if (!items.length || saving) return;
        saving = true;
        try {
            const r = await saveInBatches(items);
            const done = new Set([...r.created, ...r.skipped]);
            results = results.map((x) => (done.has(x.word) ? { ...x, inCollection: true } : x));
            for (const [k, v] of cache) {
                if (v.status === "found" && done.has(v.item.word)) cache.set(k, { status: "found", item: { ...v.item, inCollection: true } });
            }
            selected = new Set([...selected].filter((w) => !done.has(w)));
            if (r.created.length) {
                toast.success(`Added ${r.created.length} ${r.created.length === 1 ? "word" : "words"} to your collection`);
            }
            if (r.skipped.length) {
                toast.info(`${r.skipped.length} already in your collection`, { description: r.skipped.join(", ") });
            }
            if (r.failed.length) {
                toast.error(`Couldn't save ${r.failed.length} ${r.failed.length === 1 ? "word" : "words"}`, {
                    description: `${r.failed.join(", ")}. They're still selected, so you can try again.`,
                });
            }
            if (r.created.length) await invalidateAll();
        } finally {
            saving = false;
        }
    }

    function reset() {
        results = [];
        notFound = [];
        failed = [];
        runError = "";
        hasRun = false;
        selected = new Set();
        expanded = new Set();
    }
</script>

<svelte:head>
    <title>Bulk lookup · VocabVault</title>
</svelte:head>

<div class="min-h-full bg-[var(--surface-0)] text-gray-100 font-sans selection:bg-brand-darker/40 selection:text-white">
    <main class="mx-auto max-w-xl px-4 pt-4 pb-6 md:pt-6 lg:max-w-2xl">
        <h1 class="flex items-center gap-2 text-[1.375rem] md:text-[1.5rem] font-semibold tracking-tight text-white">
            <ListChecks size={20} class="text-brand" aria-hidden="true" />
            Bulk lookup
        </h1>
        <p class="mt-0.5 text-[13px] leading-snug text-gray-500">
            Paste a list of words, separated by new lines, commas or spaces. We'll fetch them all, and you choose which to keep.
        </p>

        <form
            class="mt-3"
            onsubmit={(e) => {
                e.preventDefault();
                void lookup(parsed.words);
            }}
        >
            <label class="sr-only" for="bulk-words">Words to look up</label>
            <div
                class="rounded-2xl border border-white/[0.08] bg-[var(--surface-1)] shadow-[0_1px_0_rgba(255,255,255,0.04)_inset] transition-[border-color,box-shadow] duration-200 focus-within:border-brand/45 focus-within:ring-1 focus-within:ring-brand/35"
            >
                <textarea
                    id="bulk-words"
                    bind:value={text}
                    oninput={persistDraft}
                    onkeydown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void lookup(parsed.words);
                    }}
                    rows="8"
                    disabled={running}
                    placeholder={"ubiquitous\nephemeral, pragmatic\nlaconic serendipity…"}
                    class="block min-h-44 w-full resize-y bg-transparent px-3.5 pt-3 pb-2 text-[15px] leading-relaxed text-gray-100 placeholder:text-gray-600 outline-none disabled:opacity-60"
                ></textarea>
                <div class="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] px-3 py-2">
                    <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-gray-500">
                        {#if text}
                            <button
                                type="button"
                                disabled={running}
                                onclick={() => {
                                    text = "";
                                    persistDraft();
                                    reset();
                                }}
                                class="rounded-lg px-2 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-white/[0.06] hover:text-gray-300"
                            >
                                Clear
                            </button>
                            <span class="tabular-nums text-gray-400">
                                {parsed.words.length} {parsed.words.length === 1 ? "word" : "words"}
                            </span>
                            {#if parsed.duplicates.length}
                                <span>· {parsed.duplicates.length} duplicate{parsed.duplicates.length === 1 ? "" : "s"} ignored</span>
                            {/if}
                            {#if parsed.invalid.length}
                                <span class="text-amber-300/80" title={parsed.invalid.join(" ")}>
                                    · {parsed.invalid.length} not a word
                                </span>
                            {/if}
                            {#if parsed.overLimit}
                                <span class="text-amber-300/80">· {parsed.overLimit} over the {MAX_BULK_WORDS}-word limit</span>
                            {/if}
                        {:else}
                            <button
                                type="button"
                                onclick={() => {
                                    text = SAMPLE;
                                    persistDraft();
                                }}
                                class="rounded-lg px-2 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-white/[0.06] hover:text-gray-300"
                            >
                                Try a sample
                            </button>
                        {/if}
                    </div>
                    {#if running}
                        <button
                            type="button"
                            onclick={() => (cancelRequested = true)}
                            class="flex items-center gap-2 rounded-xl border border-white/[0.1] px-3 py-2 text-[14px] font-semibold text-gray-200 transition hover:bg-white/[0.05] touch-manipulation"
                        >
                            <Square size={14} aria-hidden="true" /> Stop
                        </button>
                    {:else}
                        <button
                            type="submit"
                            disabled={!parsed.words.length}
                            class="flex items-center gap-2 rounded-xl bg-brand-deep px-3 py-2 text-[14px] font-semibold text-white transition hover:bg-brand active:scale-[0.98] touch-manipulation disabled:opacity-50 disabled:hover:bg-brand-deep disabled:active:scale-100"
                        >
                            <ListChecks size={17} strokeWidth={2.25} aria-hidden="true" />
                            Look up {parsed.words.length > 0 ? parsed.words.length : ""}
                        </button>
                    {/if}
                </div>
            </div>
            {#if text.trim() && !parsed.words.length}
                <p class="mt-2 px-1 text-[13px] text-amber-300/90" role="alert">
                    No valid words found. Use letters only, separated by new lines, commas or spaces.
                </p>
            {/if}
        </form>

        <div class="mt-5" aria-live="polite">
            {#if running}
                <div class="rounded-xl border border-white/[0.06] bg-[var(--surface-1)] px-4 py-3.5">
                    <div class="flex items-center justify-between text-[13px]">
                        <span class="flex items-center gap-2 text-gray-300">
                            <Loader size={15} class="animate-spin text-brand" aria-hidden="true" />
                            Looking up words…
                        </span>
                        <span class="tabular-nums text-gray-500">{progress.done} / {progress.total}</span>
                    </div>
                    <div
                        class="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct}
                    >
                        <div class="h-full rounded-full bg-brand transition-[width] duration-300" style:width={`${pct}%`}></div>
                    </div>
                </div>
            {/if}

            {#if hasRun && !running}
                {#if runError}
                    <div class="mb-3 flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/[0.07] px-3 py-3 text-[14px] text-red-300" role="alert">
                        <CircleAlert size={18} class="mt-0.5 shrink-0" strokeWidth={2} />
                        <p class="leading-snug">{runError}</p>
                    </div>
                {/if}

                {#if failed.length}
                    <div class="mb-3 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] px-3.5 py-3">
                        <p class="text-[13px] text-amber-200">
                            Couldn't reach the dictionary for {failed.length} {failed.length === 1 ? "word" : "words"}:
                            <span class="text-amber-100/90">{failed.join(", ")}</span>
                        </p>
                        <button
                            type="button"
                            onclick={() => void lookup([...failed], true)}
                            class="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] font-medium text-gray-200 transition hover:bg-white/[0.05] touch-manipulation"
                        >
                            <RotateCcw size={13} aria-hidden="true" /> Retry these
                        </button>
                    </div>
                {/if}

                {#if results.length === 0}
                    <div class="rounded-xl border border-dashed border-white/[0.1] px-4 py-8 text-center">
                        <p class="text-[14px] text-gray-300">No words found in the dictionary</p>
                        <p class="mt-1 text-[13px] text-gray-500">Check the spelling and try again.</p>
                    </div>
                {:else}
                    <div class="mb-3 flex items-center justify-between gap-3">
                        <div class="min-w-0">
                            <h2 class="text-[1.125rem] font-semibold tracking-tight text-white">
                                {results.length} {results.length === 1 ? "word" : "words"} found
                            </h2>
                            <p class="mt-0.5 text-[12px] text-gray-500">
                                {#if savedCount}
                                    {savedCount} already in your collection
                                {:else}
                                    Tap a card for examples, synonyms and antonyms
                                {/if}
                            </p>
                        </div>
                        {#if selectable.length > 0}
                            <button
                                type="button"
                                onclick={toggleAll}
                                class="shrink-0 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-300 transition-colors hover:border-brand/25 hover:bg-brand/10 hover:text-white touch-manipulation"
                            >
                                {allSelected ? "Deselect all" : "Select all"}
                            </button>
                        {/if}
                    </div>

                    <ul class="space-y-2" role="list">
                        {#each results as r (r.word)}
                            {@const isOpen = expanded.has(r.word)}
                            {@const isOn = r.inCollection || selected.has(r.word)}
                            <li
                                class="rounded-2xl border transition-colors {r.inCollection
                                    ? 'border-emerald-500/15 bg-emerald-500/[0.04]'
                                    : isOn
                                      ? 'border-brand/30 bg-brand/[0.05]'
                                      : 'border-white/[0.06] bg-[var(--surface-1)]'}"
                            >
                                <div class="flex items-start gap-3 p-3.5">
                                    <button
                                        type="button"
                                        onclick={() => toggle(r.word)}
                                        disabled={r.inCollection}
                                        aria-pressed={isOn}
                                        aria-label={r.inCollection ? `${r.word} is already in your collection` : `Select ${r.word}`}
                                        class="-m-1.5 shrink-0 p-1.5 touch-manipulation disabled:cursor-default"
                                    >
                                        <span
                                            class="flex h-5 w-5 items-center justify-center rounded-md border transition-colors {r.inCollection
                                                ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                                                : isOn
                                                  ? 'border-brand bg-brand text-white'
                                                  : 'border-white/20 text-transparent'}"
                                        >
                                            <Check size={13} strokeWidth={3} />
                                        </span>
                                    </button>

                                    <button
                                        type="button"
                                        onclick={() => toggleExpand(r.word)}
                                        aria-expanded={isOpen}
                                        class="min-w-0 flex-1 text-left touch-manipulation"
                                    >
                                        <span class="flex flex-wrap items-center gap-1.5">
                                            <span class="text-[16px] font-semibold capitalize tracking-tight text-white">{r.word}</span>
                                            {#each r.meanings as m (m.pos)}
                                                <span class="rounded-md border border-brand/20 bg-brand/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand">{m.pos}</span>
                                            {/each}
                                            {#if r.inCollection}
                                                <span class="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300">
                                                    <BookOpen size={12} aria-hidden="true" /> In collection
                                                </span>
                                            {/if}
                                            {#if r.query !== r.word}
                                                <span class="text-[11px] text-gray-500">from “{r.query}”</span>
                                            {/if}
                                            {#if r.baseForm}
                                                <span class="text-[11px] text-gray-500">· base form <span class="text-gray-300">{r.baseForm}</span></span>
                                            {/if}
                                        </span>
                                        {#if !isOpen}
                                            <span class="mt-1 line-clamp-2 block text-[14px] leading-relaxed text-gray-300">
                                                {r.meanings[0]?.definitions[0]}
                                            </span>
                                        {/if}
                                    </button>

                                    <button
                                        type="button"
                                        onclick={() => toggleExpand(r.word)}
                                        class="-m-1 shrink-0 rounded-lg p-1 text-gray-500 transition hover:bg-white/[0.06] hover:text-gray-300"
                                        aria-label={isOpen ? `Collapse ${r.word}` : `Expand ${r.word}`}
                                    >
                                        <ChevronDown size={18} class="transition-transform duration-200 {isOpen ? 'rotate-180' : ''}" />
                                    </button>
                                </div>

                                {#if isOpen}
                                    <div class="space-y-4 border-t border-white/[0.05] px-3.5 pt-3 pb-4 sm:pl-11">
                                        {#if r.phonetic}
                                            <p class="font-mono text-[12px] text-gray-500">{r.phonetic}</p>
                                        {/if}
                                        {#each r.meanings as m (m.pos)}
                                            <section>
                                                <h3 class="text-[11px] font-semibold uppercase tracking-wide text-brand/90">{m.pos}</h3>
                                                <ol class="mt-1.5 space-y-1.5">
                                                    {#each m.definitions as d, i (i)}
                                                        <li class="flex gap-2">
                                                            <span class="mt-0.5 font-mono text-[11px] text-gray-600">{i + 1}.</span>
                                                            <p class="text-[14px] leading-relaxed text-gray-200">{d}</p>
                                                        </li>
                                                    {/each}
                                                </ol>
                                                {#each m.examples as ex, i (i)}
                                                    <p class="mt-1.5 border-l-2 border-white/10 pl-3 text-[13px] italic leading-relaxed text-gray-400">{ex}</p>
                                                {/each}
                                            </section>
                                        {/each}
                                        <WordRelations synonyms={r.synonyms} antonyms={r.antonyms} showEmpty />
                                    </div>
                                {/if}
                            </li>
                        {/each}
                    </ul>
                {/if}

                {#if notFound.length}
                    <div class="mt-3 flex items-start gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-3 text-[12px] text-gray-500">
                        <X size={14} class="mt-px shrink-0" aria-hidden="true" />
                        <p>
                            Skipped {notFound.length} not found in any dictionary:
                            <span class="text-gray-400"
                                >{notFound.map((w) => (suggestions[w] ? `${w} (did you mean “${suggestions[w]}”?)` : w)).join(", ")}</span
                            >
                        </p>
                    </div>
                {/if}

                {#if results.length}
                    <div class="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 mt-4 lg:bottom-4">
                        {#if selectable.length > 0}
                            <button
                                type="button"
                                onclick={() => void save()}
                                disabled={selectedCount === 0 || saving}
                                class="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-deep px-4 py-3 text-[15px] font-semibold text-white shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition hover:bg-brand active:scale-[0.99] touch-manipulation disabled:border disabled:border-white/[0.08] disabled:bg-[var(--surface-2)] disabled:text-gray-500 disabled:active:scale-100"
                            >
                                {#if saving}
                                    <Loader size={18} class="animate-spin" aria-hidden="true" /> Saving…
                                {:else}
                                    <Plus size={18} strokeWidth={2.25} aria-hidden="true" />
                                    {selectedCount === 0
                                        ? "Select words to add"
                                        : `Add ${selectedCount} ${selectedCount === 1 ? "word" : "words"}`}
                                {/if}
                            </button>
                        {:else}
                            <a
                                href="/revise"
                                class="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/20 bg-[var(--surface-1)] px-4 py-3 text-[14px] font-semibold text-emerald-300 shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition hover:bg-emerald-500/10"
                            >
                                <Brain size={17} aria-hidden="true" /> All saved. Revise them now
                            </a>
                        {/if}
                    </div>
                {/if}
            {/if}
        </div>
    </main>
</div>
