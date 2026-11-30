<script lang="ts">
    import { browser } from "$app/environment";
    import { ScanText, Loader, CircleAlert, X } from "@lucide/svelte";
    import SuggestedWords from "$lib/components/SuggestedWords.svelte";
    import type { AnalyzeResponse } from "$lib/types";

    const MIN_CHARS = 20;
    const MAX_CHARS = 5000;
    const DRAFT_KEY = "vocab-analyze-draft";

    const SAMPLE =
        "The committee's decision was met with considerable skepticism. Critics argued that the proposal, though ostensibly pragmatic, would merely exacerbate the existing disparity between urban and rural schools. Its proponents, undeterred, insisted that incremental reform was preferable to the inertia that had plagued previous administrations.";

    let text = $state("");
    let isAnalyzing = $state(false);
    let error = $state("");
    let result = $state<AnalyzeResponse | null>(null);
    let charCount = $derived(text.length);
    let canAnalyze = $derived(
        text.trim().length >= MIN_CHARS && charCount <= MAX_CHARS && !isAnalyzing,
    );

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

    async function analyze(ev?: Event) {
        ev?.preventDefault();
        if (!canAnalyze) return;
        isAnalyzing = true;
        error = "";
        result = null;
        try {
            const res = await fetch("/api/analyze", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text }),
            });
            const body = (await res.json().catch(() => null)) as
                | (AnalyzeResponse & { error?: string })
                | null;
            if (!res.ok || !body) {
                throw new Error(body?.error ?? "Couldn't analyze the text. Please try again.");
            }
            result = body;
        } catch (err) {
            error = err instanceof Error ? err.message : "Something went wrong.";
        } finally {
            isAnalyzing = false;
        }
    }

    function reset() {
        result = null;
        error = "";
    }

    function useSample() {
        text = SAMPLE;
        persistDraft();
        reset();
    }

    function onKeydown(e: KeyboardEvent) {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void analyze();
    }
</script>

<svelte:head>
    <title>Analyze text · VocabVault</title>
</svelte:head>

<div
    class="min-h-full bg-[var(--surface-0)] text-gray-100 font-sans selection:bg-brand-darker/40 selection:text-white"
>
    <main class="mx-auto max-w-xl px-4 pt-4 pb-6 md:pt-6 lg:max-w-2xl">
        <h1 class="text-[1.375rem] md:text-[1.5rem] font-semibold tracking-tight text-white">
            Analyze text
        </h1>
        <p class="mt-0.5 text-[13px] leading-snug text-gray-500">
            Paste a paragraph, article or book excerpt. We'll pick out the words worth learning.
        </p>

        <form class="mt-3" onsubmit={analyze}>
            <label class="sr-only" for="analyze-text">Text to analyze</label>
            <div
                class="rounded-2xl border border-white/[0.08] bg-[var(--surface-1)] shadow-[0_1px_0_rgba(255,255,255,0.04)_inset] transition-[border-color,box-shadow] duration-200 focus-within:border-brand/45 focus-within:ring-1 focus-within:ring-brand/35"
            >
                <textarea
                    id="analyze-text"
                    bind:value={text}
                    oninput={persistDraft}
                    onkeydown={onKeydown}
                    rows="7"
                    maxlength={MAX_CHARS}
                    placeholder="Paste or type a paragraph…"
                    class="block min-h-40 w-full resize-y bg-transparent px-3.5 pt-3 pb-2 text-[15px] leading-relaxed text-gray-100 placeholder:text-gray-600 outline-none"
                ></textarea>
                <div class="flex items-center justify-between gap-2 border-t border-white/[0.05] px-3 py-2">
                    <div class="flex items-center gap-1">
                        {#if text}
                            <button
                                type="button"
                                onclick={() => {
                                    text = "";
                                    persistDraft();
                                    reset();
                                }}
                                class="rounded-lg px-2 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-white/[0.06] hover:text-gray-300"
                            >
                                Clear
                            </button>
                        {:else}
                            <button
                                type="button"
                                onclick={useSample}
                                class="rounded-lg px-2 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-white/[0.06] hover:text-gray-300"
                            >
                                Try a sample
                            </button>
                        {/if}
                        <span
                            class="text-[11px] tabular-nums {charCount > MAX_CHARS * 0.9
                                ? 'text-amber-400/80'
                                : 'text-gray-600'}"
                        >
                            {charCount.toLocaleString()} / {MAX_CHARS.toLocaleString()}
                        </span>
                    </div>
                    <button
                        type="submit"
                        disabled={!canAnalyze}
                        class="flex items-center gap-2 rounded-xl bg-brand-deep px-3 py-2 text-[14px] font-semibold text-white transition hover:bg-brand active:scale-[0.98] touch-manipulation disabled:opacity-50 disabled:hover:bg-brand-deep disabled:active:scale-100"
                    >
                        {#if isAnalyzing}
                            <Loader size={17} class="animate-spin" aria-hidden="true" />
                            Analyzing…
                        {:else}
                            <ScanText size={17} strokeWidth={2.25} aria-hidden="true" />
                            Analyze
                        {/if}
                    </button>
                </div>
            </div>
            {#if text.trim().length > 0 && text.trim().length < MIN_CHARS}
                <p class="mt-2 px-1 text-[12px] text-gray-500">
                    Add a bit more text — at least a full sentence.
                </p>
            {/if}
        </form>

        <div class="mt-5" aria-live="polite">
            {#if error}
                <div
                    class="relative flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/[0.07] px-3 py-3 text-[14px] text-red-300"
                    role="alert"
                >
                    <CircleAlert size={18} class="mt-0.5 shrink-0" strokeWidth={2} />
                    <p class="flex-1 pr-8 leading-snug">{error}</p>
                    <button
                        type="button"
                        onclick={() => (error = "")}
                        class="absolute top-2.5 right-2.5 rounded-lg p-1.5 text-red-300/90 transition hover:bg-red-500/10 hover:text-red-200"
                        aria-label="Dismiss error"
                    >
                        <X size={16} strokeWidth={2} />
                    </button>
                </div>
            {/if}

            {#if isAnalyzing}
                <p class="mb-3 text-[13px] text-gray-500">Reading your text and checking the dictionary…</p>
                <ul class="space-y-2" aria-hidden="true">
                    {#each [0, 1, 2] as i (i)}
                        <li class="animate-pulse rounded-2xl border border-white/[0.06] bg-[var(--surface-1)] p-4">
                            <div class="h-4 w-28 rounded bg-white/[0.07]"></div>
                            <div class="mt-3 h-3 w-full rounded bg-white/[0.05]"></div>
                            <div class="mt-2 h-3 w-2/3 rounded bg-white/[0.05]"></div>
                        </li>
                    {/each}
                </ul>
            {/if}

            {#if result && !isAnalyzing}
                {#if result.words.length === 0}
                    <div
                        class="rounded-xl border border-dashed border-white/[0.1] px-4 py-8 text-center"
                    >
                        <p class="text-[14px] text-gray-300">No new vocabulary found</p>
                        <p class="mt-1 text-[13px] text-gray-500">
                            {#if result.skippedSaved.length}
                                The interesting words here are already in your collection.
                            {:else}
                                This text mostly uses everyday words. Try something more advanced.
                            {/if}
                        </p>
                    </div>
                {:else}
                    <SuggestedWords
                        words={result.words}
                        skippedSaved={result.skippedSaved}
                        engine={result.engine}
                    />
                {/if}
            {/if}
        </div>
    </main>
</div>
