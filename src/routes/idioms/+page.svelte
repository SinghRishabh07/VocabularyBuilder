<script lang="ts">
    import { onMount } from "svelte";
    import { invalidateAll } from "$app/navigation";
    import {
        MessageSquareQuote,
        CircleAlert,
        RotateCcw,
        Plus,
        BookOpen,
        Loader,
        Brain,
        Check,
    } from "@lucide/svelte";
    import { toast } from "svelte-sonner";
    import type { AddWordPayload, DailyIdiom, DailyIdiomsView, SaveWordsResponse } from "$lib/types";

    let view = $state<DailyIdiomsView | null>(null);
    let loading = $state(true);
    let error = $state("");
    /** phrases currently being saved */
    let saving = $state<Set<string>>(new Set());

    let unsaved = $derived(view?.idioms.filter((i) => !i.inCollection) ?? []);
    let dateLabel = $derived(
        view
            ? new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(
                  new Date(`${view.date}T00:00:00Z`),
              )
            : "",
    );

    async function load() {
        loading = true;
        error = "";
        try {
            const res = await fetch("/api/daily/idioms");
            const body = (await res.json().catch(() => null)) as (DailyIdiomsView & { error?: string }) | null;
            if (!res.ok || !body?.idioms) throw new Error(body?.error ?? "Couldn't load today's idioms. Please try again.");
            view = body;
        } catch (err) {
            error = err instanceof Error ? err.message : "Something went wrong.";
        } finally {
            loading = false;
        }
    }

    onMount(() => {
        void load();
    });

    function toPayload(i: DailyIdiom): AddWordPayload {
        return {
            word: i.phrase,
            kind: "idiom",
            meanings: i.meanings.map((m, idx) => ({
                pos: m.pos,
                definitions: m.definitions,
                // The usage example is stored with the first meaning (used by the idiom quiz)
                examples: idx === 0 ? i.examples : [],
            })),
            synonyms: [],
            antonyms: [],
        };
    }

    async function save(items: DailyIdiom[]) {
        if (!view || !items.length) return;
        saving = new Set([...saving, ...items.map((i) => i.phrase)]);
        try {
            const res = await fetch("/api/words", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ words: items.map(toPayload) }),
            });
            const body = (await res.json().catch(() => null)) as (SaveWordsResponse & { error?: string }) | null;
            if (!res.ok || !body) throw new Error(body?.error ?? "Failed to save");
            const done = new Set([...body.created.map((c) => c.word), ...body.skipped]);
            view = { ...view, idioms: view.idioms.map((i) => (done.has(i.phrase) ? { ...i, inCollection: true } : i)) };
            const n = body.created.length;
            if (n) toast.success(`Added ${n} ${n === 1 ? "idiom" : "idioms"} to your collection`);
            else if (body.skipped.length) toast.info("Already in your collection");
            if (body.failed?.length) toast.error(`Couldn't save: ${body.failed.join(", ")}`);
            if (n) await invalidateAll();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save. Try again.");
        } finally {
            const s = new Set(saving);
            for (const i of items) s.delete(i.phrase);
            saving = s;
        }
    }

    /** Bold the idiom inside its example sentence when it appears as written. */
    function highlight(sentence: string, phrase: string) {
        const i = sentence.toLowerCase().indexOf(phrase.toLowerCase());
        if (i === -1) return [{ text: sentence, hit: false }];
        return [
            { text: sentence.slice(0, i), hit: false },
            { text: sentence.slice(i, i + phrase.length), hit: true },
            { text: sentence.slice(i + phrase.length), hit: false },
        ];
    }

    function posLabel(pos: string) {
        return pos === "phrase" ? "phrase" : `${pos} phrase`;
    }
</script>

<svelte:head>
    <title>Daily idioms · VocabVault</title>
</svelte:head>

<div class="min-h-full bg-[var(--surface-0)] text-gray-100 font-sans selection:bg-brand-darker/40 selection:text-white">
    <main class="mx-auto max-w-xl px-4 pt-4 pb-6 md:pt-6 lg:max-w-2xl">
        <h1 class="flex items-center gap-2 text-[1.375rem] md:text-[1.5rem] font-semibold tracking-tight text-white">
            <MessageSquareQuote size={20} class="text-brand" aria-hidden="true" />
            Daily idioms
        </h1>
        <p class="mt-0.5 text-[13px] leading-snug text-gray-500">
            Five idioms and phrases a day, with what they mean and how to use them. New ones tomorrow.
        </p>

        <div class="mt-4" aria-live="polite">
            {#if loading}
                <ul class="space-y-2.5" aria-hidden="true">
                    {#each [0, 1, 2, 3, 4] as i (i)}
                        <li class="animate-pulse rounded-2xl border border-white/[0.06] bg-[var(--surface-1)] p-4">
                            <div class="h-5 w-44 rounded bg-white/[0.08]"></div>
                            <div class="mt-3 h-3 w-full rounded bg-white/[0.05]"></div>
                            <div class="mt-2 h-3 w-2/3 rounded bg-white/[0.05]"></div>
                        </li>
                    {/each}
                </ul>
                <p class="sr-only">Loading today's idioms…</p>
            {:else if error}
                <div class="rounded-xl border border-red-500/25 bg-red-500/[0.07] px-4 py-4" role="alert">
                    <p class="flex items-start gap-2.5 text-[14px] text-red-300">
                        <CircleAlert size={18} class="mt-0.5 shrink-0" strokeWidth={2} />
                        <span class="leading-snug">{error}</span>
                    </p>
                    <button
                        type="button"
                        onclick={() => void load()}
                        class="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-2 text-[13px] font-medium text-gray-200 transition hover:bg-white/[0.05] touch-manipulation"
                    >
                        <RotateCcw size={14} aria-hidden="true" /> Try again
                    </button>
                </div>
            {:else if view}
                <div class="mb-3 flex items-center justify-between gap-3">
                    <p class="text-[11px] font-semibold uppercase tracking-wide text-brand/80">{dateLabel}</p>
                    {#if unsaved.length > 1}
                        <button
                            type="button"
                            onclick={() => void save(unsaved)}
                            disabled={saving.size > 0}
                            class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-300 transition-colors hover:border-brand/25 hover:bg-brand/10 hover:text-white touch-manipulation disabled:opacity-60"
                        >
                            <Plus size={13} aria-hidden="true" /> Add all {unsaved.length}
                        </button>
                    {/if}
                </div>

                <ol class="space-y-2.5">
                    {#each view.idioms as idiom, n (idiom.phrase)}
                        {@const isSaving = saving.has(idiom.phrase)}
                        <li
                            class="rounded-2xl border p-4 transition-colors {idiom.inCollection
                                ? 'border-emerald-500/15 bg-emerald-500/[0.04]'
                                : 'border-white/[0.08] bg-[var(--surface-1)]'}"
                        >
                            <div class="flex items-start justify-between gap-3">
                                <div class="min-w-0">
                                    <p class="text-[11px] font-semibold tabular-nums text-gray-600">{n + 1} / {view.idioms.length}</p>
                                    <h2 class="mt-0.5 text-[1.125rem] font-semibold leading-snug tracking-tight text-white first-letter:uppercase">
                                        {idiom.phrase}
                                    </h2>
                                </div>
                                {#if idiom.inCollection}
                                    <span class="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 text-[12px] font-medium text-emerald-300">
                                        <BookOpen size={13} aria-hidden="true" /> Saved
                                    </span>
                                {:else}
                                    <button
                                        type="button"
                                        onclick={() => void save([idiom])}
                                        disabled={isSaving}
                                        aria-label={`Add “${idiom.phrase}” to your collection`}
                                        class="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-brand-deep px-3 py-1.5 text-[13px] font-semibold text-white transition hover:bg-brand active:scale-[0.98] touch-manipulation disabled:opacity-60"
                                    >
                                        {#if isSaving}
                                            <Loader size={14} class="animate-spin" aria-hidden="true" />
                                        {:else}
                                            <Plus size={14} strokeWidth={2.5} aria-hidden="true" />
                                        {/if}
                                        Add
                                    </button>
                                {/if}
                            </div>

                            <div class="mt-2.5 space-y-2">
                                {#each idiom.meanings as m, mi (mi)}
                                    <div>
                                        <span class="inline-block rounded-md border border-amber-400/20 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                                            {posLabel(m.pos)}
                                        </span>
                                        <ul class="mt-1 space-y-1">
                                            {#each m.definitions as d, di (di)}
                                                <li class="text-[14px] leading-relaxed text-gray-200">{d}</li>
                                            {/each}
                                        </ul>
                                    </div>
                                {/each}
                            </div>

                            {#each idiom.examples as ex, ei (ei)}
                                <p class="mt-2.5 border-l-2 border-white/10 pl-3 text-[13px] italic leading-relaxed text-gray-400">
                                    {#each highlight(ex, idiom.phrase) as seg, si (si)}
                                        {#if seg.hit}
                                            <mark class="rounded bg-brand/15 px-0.5 not-italic font-medium text-brand-bright">{seg.text}</mark>
                                        {:else}
                                            {seg.text}
                                        {/if}
                                    {/each}
                                </p>
                            {/each}
                        </li>
                    {/each}
                </ol>

                {#if view.idioms.every((i) => i.inCollection)}
                    <a
                        href="/revise"
                        class="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/20 bg-[var(--surface-1)] px-4 py-3 text-[14px] font-semibold text-emerald-300 transition hover:bg-emerald-500/10"
                    >
                        <Check size={16} aria-hidden="true" /> All saved. <Brain size={16} aria-hidden="true" /> Test yourself in Revise
                    </a>
                {/if}
                <p class="mt-4 px-1 text-[12px] text-gray-500">
                    Know another idiom? Type it into the <a href="/dashboard?focus=search" class="font-medium text-brand hover:text-brand-bright">Lookup box</a>; it works with phrases too.
                </p>
            {/if}
        </div>
    </main>
</div>
