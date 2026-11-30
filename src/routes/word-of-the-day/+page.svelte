<script lang="ts">
    import { onMount } from "svelte";
    import { invalidateAll } from "$app/navigation";
    import {
        Sparkles,
        Loader,
        CircleAlert,
        Plus,
        BookOpen,
        RotateCcw,
        WifiOff,
        Newspaper,
        Brain,
    } from "@lucide/svelte";
    import { toast } from "svelte-sonner";
    import WordRelations from "$lib/components/WordRelations.svelte";
    import type { AddWordPayload, DailyWordView } from "$lib/types";

    let word = $state<DailyWordView | null>(null);
    let loading = $state(true);
    let error = $state("");
    let saving = $state(false);

    let dateLabel = $derived(
        word
            ? new Intl.DateTimeFormat(undefined, {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  timeZone: "UTC",
              }).format(new Date(`${word.date}T00:00:00Z`))
            : "",
    );

    async function load() {
        loading = true;
        error = "";
        try {
            const res = await fetch("/api/daily/word");
            const body = (await res.json().catch(() => null)) as
                | (DailyWordView & { error?: string })
                | null;
            if (!res.ok || !body?.word) {
                throw new Error(body?.error ?? "Couldn't load today's word. Please try again.");
            }
            word = body;
        } catch (err) {
            error = err instanceof Error ? err.message : "Something went wrong.";
        } finally {
            loading = false;
        }
    }

    onMount(() => {
        void load();
    });

    async function save() {
        if (!word || word.inCollection || saving) return;
        const payload: AddWordPayload = {
            word: word.word,
            meanings: word.meanings.map((m) => ({
                pos: m.pos,
                definitions: m.definitions,
                examples: m.examples,
            })),
            synonyms: word.synonyms,
            antonyms: word.antonyms,
        };
        saving = true;
        try {
            const res = await fetch("/api/words", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            if (res.status === 409) {
                toast.info("Already in your collection");
                word = { ...word, inCollection: true };
                return;
            }
            if (!res.ok) {
                const body = (await res.json().catch(() => null)) as { error?: string } | null;
                throw new Error(body?.error ?? "Failed to save word");
            }
            word = { ...word, inCollection: true };
            toast.success("Saved to your collection");
            await invalidateAll();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save word. Try again.");
        } finally {
            saving = false;
        }
    }
</script>

<svelte:head>
    <title>Word of the day · VocabVault</title>
</svelte:head>

<div class="min-h-full bg-[var(--surface-0)] text-gray-100 font-sans selection:bg-brand-darker/40 selection:text-white">
    <main class="mx-auto max-w-xl px-4 pt-4 pb-6 md:pt-6">
        <h1 class="flex items-center gap-2 text-[1.375rem] md:text-[1.5rem] font-semibold tracking-tight text-white">
            <Sparkles size={20} class="text-brand" aria-hidden="true" />
            Word of the day
        </h1>
        <p class="mt-0.5 text-[13px] leading-snug text-gray-500">
            One new word every day, picked for you. It stays the same until tomorrow.
        </p>

        <div class="mt-4" aria-live="polite">
            {#if loading}
                <div class="animate-pulse rounded-2xl border border-white/[0.06] bg-[var(--surface-1)] p-5" aria-hidden="true">
                    <div class="h-3 w-32 rounded bg-white/[0.06]"></div>
                    <div class="mt-4 h-8 w-48 rounded bg-white/[0.08]"></div>
                    <div class="mt-5 h-3 w-full rounded bg-white/[0.05]"></div>
                    <div class="mt-2 h-3 w-4/5 rounded bg-white/[0.05]"></div>
                    <div class="mt-6 flex gap-2">
                        <div class="h-6 w-16 rounded-full bg-white/[0.05]"></div>
                        <div class="h-6 w-20 rounded-full bg-white/[0.05]"></div>
                        <div class="h-6 w-14 rounded-full bg-white/[0.05]"></div>
                    </div>
                </div>
                <p class="sr-only">Loading today's word…</p>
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
            {:else if word}
                <article class="rounded-2xl border border-white/[0.08] bg-[var(--surface-1)] p-4 md:p-5">
                    <p class="text-[11px] font-semibold uppercase tracking-wide text-brand/80">{dateLabel}</p>

                    <div class="mt-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div class="min-w-0">
                            <h2 class="text-[2rem] font-semibold capitalize leading-tight tracking-tight text-white">
                                {word.word}
                            </h2>
                            {#if word.phonetic}
                                <p class="mt-0.5 font-mono text-[13px] text-gray-500">{word.phonetic}</p>
                            {/if}
                        </div>

                        {#if word.inCollection}
                            <div class="flex w-fit shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1.5 text-[13px] font-medium text-emerald-300">
                                <BookOpen size={15} strokeWidth={2} aria-hidden="true" />
                                In your collection
                            </div>
                        {:else}
                            <button
                                type="button"
                                onclick={() => void save()}
                                disabled={saving}
                                class="flex w-fit shrink-0 items-center gap-2 rounded-xl bg-brand-deep px-3.5 py-2 text-[14px] font-semibold text-white transition hover:bg-brand active:scale-[0.98] touch-manipulation disabled:opacity-60 disabled:active:scale-100"
                            >
                                {#if saving}
                                    <Loader size={17} class="animate-spin" aria-hidden="true" /> Saving…
                                {:else}
                                    <Plus size={17} strokeWidth={2.25} aria-hidden="true" /> Add to collection
                                {/if}
                            </button>
                        {/if}
                    </div>

                    {#if word.source === "offline"}
                        <p class="mt-3 flex items-center gap-1.5 text-[12px] text-amber-300/80">
                            <WifiOff size={13} aria-hidden="true" />
                            The dictionary is unreachable, so this is a short definition. Full details will load later.
                        </p>
                    {/if}

                    <div class="mt-5 space-y-5">
                        {#each word.meanings as meaning (meaning.pos)}
                            <section>
                                <span class="inline-block rounded-md border border-brand/20 bg-brand/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-brand">
                                    {meaning.pos}
                                </span>
                                <ol class="mt-2 space-y-2">
                                    {#each meaning.definitions as def, i (i)}
                                        <li class="flex gap-2.5">
                                            <span class="mt-0.5 font-mono text-[12px] text-gray-600">{i + 1}.</span>
                                            <p class="text-[15px] leading-relaxed text-gray-200">{def}</p>
                                        </li>
                                    {/each}
                                </ol>
                                {#if meaning.examples.length}
                                    <h3 class="mt-3 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Examples</h3>
                                    <ul class="mt-1.5 space-y-1.5">
                                        {#each meaning.examples as ex, i (i)}
                                            <li class="border-l-2 border-white/10 pl-3 text-[13px] italic leading-relaxed text-gray-400">{ex}</li>
                                        {/each}
                                    </ul>
                                {/if}
                            </section>
                        {/each}
                    </div>

                    {#if word.synonyms.length || word.antonyms.length}
                        <div class="mt-5 border-t border-white/[0.06] pt-4">
                            <WordRelations synonyms={word.synonyms} antonyms={word.antonyms} />
                        </div>
                    {/if}
                </article>

                <div class="mt-4 grid grid-cols-2 gap-2.5">
                    <a
                        href="/article"
                        class="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-3 text-[13px] font-semibold text-gray-200 transition hover:border-brand/25 hover:bg-brand/[0.06] touch-manipulation"
                    >
                        <Newspaper size={16} class="text-brand" aria-hidden="true" /> Today's article
                    </a>
                    <a
                        href="/revise"
                        class="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-3 text-[13px] font-semibold text-gray-200 transition hover:border-brand/25 hover:bg-brand/[0.06] touch-manipulation"
                    >
                        <Brain size={16} class="text-brand" aria-hidden="true" /> Revise words
                    </a>
                </div>
            {/if}
        </div>
    </main>
</div>
