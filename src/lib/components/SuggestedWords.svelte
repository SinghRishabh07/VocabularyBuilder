<script lang="ts">
    import { invalidateAll } from "$app/navigation";
    import { Check, BookOpen, Plus, Sparkles, Brain, Loader } from "@lucide/svelte";
    import { toast } from "svelte-sonner";
    import type { AddWordPayload, AnalyzedWord, SaveWordsResponse } from "$lib/types";

    /**
     * Selectable list of vocabulary suggestions with a sticky "Add N words" bar.
     * Used by the paragraph analyzer and the Daily Article. Saving goes through
     * the batch form of POST /api/words, which skips words already saved.
     */
    let {
        words,
        skippedSaved = [],
        engine = "dictionary",
        heading,
    } = $props<{
        words: AnalyzedWord[];
        skippedSaved?: string[];
        engine?: "ai" | "dictionary" | "none";
        heading?: string;
    }>();

    /** words selected for saving */
    let selected = $state<Set<string>>(new Set());
    /** words that are now in the collection (saved now or already there) */
    let inCollection = $state<Set<string>>(new Set());
    let isSaving = $state(false);

    // New suggestions → everything selected, nothing saved yet
    $effect(() => {
        selected = new Set(words.map((w: AnalyzedWord) => w.word));
        inCollection = new Set();
    });

    let selectable = $derived(words.filter((w: AnalyzedWord) => !inCollection.has(w.word)));
    let selectedCount = $derived(selectable.filter((w: AnalyzedWord) => selected.has(w.word)).length);
    let allSelected = $derived(selectable.length > 0 && selectedCount === selectable.length);

    function toggle(word: string) {
        if (inCollection.has(word)) return;
        const next = new Set(selected);
        if (next.has(word)) next.delete(word);
        else next.add(word);
        selected = next;
    }

    function toggleAll() {
        selected = allSelected ? new Set() : new Set(selectable.map((w: AnalyzedWord) => w.word));
    }

    function toPayload(w: AnalyzedWord): AddWordPayload {
        return {
            word: w.word,
            meanings: [
                {
                    pos: w.pos,
                    definitions: [w.meaning],
                    examples: [w.sentence || w.example || ""].filter(Boolean),
                },
            ],
        };
    }

    async function saveSelected() {
        if (isSaving) return;
        const toSave = selectable.filter((w: AnalyzedWord) => selected.has(w.word));
        if (!toSave.length) return;
        isSaving = true;
        try {
            const res = await fetch("/api/words", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ words: toSave.map(toPayload) }),
            });
            const body = (await res.json().catch(() => null)) as
                | (SaveWordsResponse & { error?: string })
                | null;
            if (!res.ok || !body) {
                throw new Error(body?.error ?? "Failed to save words");
            }
            const done = new Set(inCollection);
            for (const c of body.created) done.add(c.word);
            for (const s of body.skipped) done.add(s);
            inCollection = done;
            const n = body.created.length;
            if (n > 0) {
                toast.success(`Added ${n} ${n === 1 ? "word" : "words"} to your collection`);
            }
            if (body.skipped.length > 0) {
                toast.info(`${body.skipped.length} already in your collection`, {
                    description: body.skipped.join(", "),
                });
            }
            if (body.failed?.length) {
                toast.error(`Couldn't save ${body.failed.length} ${body.failed.length === 1 ? "word" : "words"}`, {
                    description: `${body.failed.join(", ")}. Please try again.`,
                });
            }
            await invalidateAll();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save words");
        } finally {
            isSaving = false;
        }
    }

    /** Split a sentence so the target word can be highlighted without {@html}. */
    function highlight(sentence: string, surface: string) {
        const i = sentence.toLowerCase().indexOf(surface.toLowerCase());
        if (i === -1 || !surface) return [{ text: sentence, hit: false }];
        return [
            { text: sentence.slice(0, i), hit: false },
            { text: sentence.slice(i, i + surface.length), hit: true },
            { text: sentence.slice(i + surface.length), hit: false },
        ];
    }
</script>

<div class="mb-3 flex items-center justify-between gap-3">
    <div class="min-w-0">
        <h2 class="text-[1.125rem] font-semibold tracking-tight text-white">
            {heading ?? `${words.length} ${words.length === 1 ? "word" : "words"} worth learning`}
        </h2>
        <p class="mt-0.5 flex items-center gap-1 text-[11px] text-gray-500">
            {#if engine === "ai"}
                <Sparkles size={11} aria-hidden="true" /> Picked with AI, meanings matched to context
            {:else}
                <BookOpen size={11} aria-hidden="true" /> Dictionary meanings matched to context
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
    {#each words as w (w.word)}
        {@const saved = inCollection.has(w.word)}
        {@const isOn = saved || selected.has(w.word)}
        <li id={`word-${w.word}`}>
            <button
                type="button"
                onclick={() => toggle(w.word)}
                disabled={saved}
                aria-pressed={isOn}
                class="group flex w-full gap-3 rounded-2xl border p-4 text-left transition-colors duration-150 touch-manipulation {saved
                    ? 'border-emerald-500/15 bg-emerald-500/[0.04] cursor-default'
                    : isOn
                      ? 'border-brand/30 bg-brand/[0.06]'
                      : 'border-white/[0.06] bg-[var(--surface-1)] hover:bg-white/[0.04]'}"
            >
                <span
                    class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors {saved
                        ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                        : isOn
                          ? 'border-brand bg-brand text-white'
                          : 'border-white/20 text-transparent'}"
                    aria-hidden="true"
                >
                    <Check size={13} strokeWidth={3} />
                </span>
                <span class="min-w-0 flex-1">
                    <span class="flex flex-wrap items-center gap-2">
                        <span class="text-[16px] font-semibold capitalize tracking-tight text-white">
                            {w.word}
                        </span>
                        <span
                            class="inline-block rounded-md border border-brand/20 bg-brand/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand"
                        >
                            {w.pos}
                        </span>
                        {#if saved}
                            <span class="text-[11px] font-medium text-emerald-300">In collection</span>
                        {/if}
                    </span>
                    <span class="mt-1.5 block text-[14px] leading-relaxed text-gray-200">
                        {w.meaning}
                    </span>
                    {#if w.simple}
                        <span class="mt-1 block text-[13px] leading-relaxed text-gray-400">
                            <span class="text-gray-500">In simple terms:</span>
                            {w.simple}
                        </span>
                    {/if}
                    {#if w.sentence}
                        <span
                            class="mt-2.5 block border-l-2 border-white/10 pl-3 text-[13px] italic leading-relaxed text-gray-400"
                        >
                            {#each highlight(w.sentence, w.surface) as seg, i (i)}
                                {#if seg.hit}
                                    <mark class="rounded bg-brand/15 px-0.5 not-italic font-medium text-brand-bright">{seg.text}</mark>
                                {:else}
                                    {seg.text}
                                {/if}
                            {/each}
                        </span>
                    {/if}
                </span>
            </button>
        </li>
    {/each}
</ul>

{#if skippedSaved.length}
    <p class="mt-3 px-1 text-[12px] text-gray-500">
        Already in your collection: {skippedSaved.join(", ")}
    </p>
{/if}

<div class="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 mt-4 lg:bottom-4">
    {#if selectable.length > 0}
        <button
            type="button"
            onclick={() => void saveSelected()}
            disabled={selectedCount === 0 || isSaving}
            class="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-deep px-4 py-3 text-[15px] font-semibold text-white shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition hover:bg-brand active:scale-[0.99] touch-manipulation disabled:border disabled:border-white/[0.08] disabled:bg-[var(--surface-2)] disabled:text-gray-500 disabled:active:scale-100"
        >
            {#if isSaving}
                <Loader size={18} class="animate-spin" aria-hidden="true" />
                Saving…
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
            <Brain size={17} aria-hidden="true" />
            All saved. Revise them now
        </a>
    {/if}
</div>
