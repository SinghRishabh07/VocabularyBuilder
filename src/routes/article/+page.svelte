<script lang="ts">
    import { onMount } from "svelte";
    import {
        Newspaper,
        CircleAlert,
        RotateCcw,
        ExternalLink,
        Clock,
        Sparkles,
    } from "@lucide/svelte";
    import SuggestedWords from "$lib/components/SuggestedWords.svelte";
    import { TOPIC_LABELS } from "$lib/articleTopics";
    import type { DailyArticleView } from "$lib/types";

    let article = $state<DailyArticleView | null>(null);
    let loading = $state(true);
    let error = $state("");
    let imageFailed = $state(false);

    async function load() {
        loading = true;
        error = "";
        try {
            const res = await fetch("/api/daily/article");
            const body = (await res.json().catch(() => null)) as
                | (DailyArticleView & { error?: string })
                | null;
            if (!res.ok || !body?.title) {
                throw new Error(body?.error ?? "Couldn't load today's article. Please try again.");
            }
            article = body;
            imageFailed = false;
        } catch (err) {
            error = err instanceof Error ? err.message : "Something went wrong.";
        } finally {
            loading = false;
        }
    }

    onMount(() => {
        void load();
    });

    function formatDate(iso: string | null): string {
        if (!iso) return "";
        return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(iso));
    }

    function escapeRe(s: string) {
        return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    /**
     * Description split into segments so vocabulary words can be highlighted
     * (and linked to their card below) without {@html}.
     */
    let segments = $derived.by(() => {
        if (!article) return [];
        const forms = new Map<string, string>();
        for (const w of article.words) {
            forms.set(w.surface.toLowerCase(), w.word);
            forms.set(w.word.toLowerCase(), w.word);
        }
        if (!forms.size) return [{ text: article.description, word: null as string | null }];
        const re = new RegExp(
            `\\b(${[...forms.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join("|")})\\b`,
            "gi",
        );
        const out: { text: string; word: string | null }[] = [];
        let last = 0;
        for (const m of article.description.matchAll(re)) {
            const i = m.index ?? 0;
            if (i > last) out.push({ text: article.description.slice(last, i), word: null });
            out.push({ text: m[0], word: forms.get(m[0].toLowerCase()) ?? null });
            last = i + m[0].length;
        }
        if (last < article.description.length) out.push({ text: article.description.slice(last), word: null });
        return out;
    });

    function jumpTo(word: string) {
        document.getElementById(`word-${word}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
</script>

<svelte:head>
    <title>Daily article · VocabVault</title>
</svelte:head>

<div class="min-h-full bg-[var(--surface-0)] text-gray-100 font-sans selection:bg-brand-darker/40 selection:text-white">
    <main class="mx-auto max-w-xl px-4 pt-4 pb-6 md:pt-6 lg:max-w-2xl">
        <h1 class="flex items-center gap-2 text-[1.375rem] md:text-[1.5rem] font-semibold tracking-tight text-white">
            <Newspaper size={20} class="text-brand" aria-hidden="true" />
            Daily article
        </h1>
        <p class="mt-0.5 text-[13px] leading-snug text-gray-500">
            One well-written article a day from a trusted publication. Read it, then keep the words you didn't know.
        </p>

        <div class="mt-4" aria-live="polite">
            {#if loading}
                <div class="animate-pulse overflow-hidden rounded-2xl border border-white/[0.06] bg-[var(--surface-1)]" aria-hidden="true">
                    <div class="aspect-[2/1] w-full bg-white/[0.04]"></div>
                    <div class="p-4">
                        <div class="h-3 w-40 rounded bg-white/[0.06]"></div>
                        <div class="mt-3 h-6 w-4/5 rounded bg-white/[0.08]"></div>
                        <div class="mt-4 h-3 w-full rounded bg-white/[0.05]"></div>
                        <div class="mt-2 h-3 w-2/3 rounded bg-white/[0.05]"></div>
                    </div>
                </div>
                <p class="mt-3 text-[13px] text-gray-500">Fetching today's article and picking out vocabulary…</p>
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
            {:else if article}
                <article class="overflow-hidden rounded-2xl border border-white/[0.08] bg-[var(--surface-1)]">
                    {#if article.imageUrl && !imageFailed}
                        <img
                            src={article.imageUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            referrerpolicy="no-referrer"
                            onerror={() => (imageFailed = true)}
                            class="aspect-[2/1] w-full object-cover"
                        />
                    {/if}
                    <div class="p-4 md:p-5">
                        <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] text-gray-500">
                            <span class="rounded-md border border-brand/20 bg-brand/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-brand">
                                {TOPIC_LABELS[article.topic]}
                            </span>
                            <span class="font-medium text-gray-300">{article.source}</span>
                            {#if article.publishedAt}
                                <span aria-hidden="true">·</span>
                                <time datetime={article.publishedAt}>{formatDate(article.publishedAt)}</time>
                            {/if}
                            {#if article.readingMinutes}
                                <span aria-hidden="true">·</span>
                                <span class="inline-flex items-center gap-1">
                                    <Clock size={12} aria-hidden="true" />{article.readingMinutes} min read
                                </span>
                            {/if}
                        </div>

                        <h2 class="mt-2.5 text-[1.25rem] font-semibold leading-snug tracking-tight text-white md:text-[1.375rem]">
                            {article.title}
                        </h2>

                        <p class="mt-2.5 text-[15px] leading-relaxed text-gray-300">
                            {#each segments as seg, i (i)}
                                {#if seg.word}
                                    <button
                                        type="button"
                                        onclick={() => jumpTo(seg.word!)}
                                        class="rounded bg-brand/15 px-0.5 font-medium text-brand-bright underline decoration-brand/40 decoration-dotted underline-offset-2 hover:bg-brand/25"
                                        title="See meaning"
                                    >{seg.text}</button>
                                {:else}
                                    {seg.text}
                                {/if}
                            {/each}
                        </p>

                        <a
                            href={article.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            class="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-deep px-4 py-3 text-[15px] font-semibold text-white transition hover:bg-brand active:scale-[0.99] touch-manipulation sm:w-fit"
                        >
                            Read the full article on {article.source}
                            <ExternalLink size={16} aria-hidden="true" />
                        </a>
                    </div>
                </article>

                <section class="mt-6">
                    {#if article.words.length}
                        <SuggestedWords
                            words={article.words}
                            skippedSaved={article.skippedSaved}
                            engine={article.engine}
                            heading="Words to learn from this article"
                        />
                    {:else}
                        <div class="rounded-xl border border-dashed border-white/[0.1] px-4 py-8 text-center">
                            <Sparkles size={22} class="mx-auto text-gray-600" aria-hidden="true" />
                            {#if article.engine === "none"}
                                <p class="mt-2 text-[14px] text-gray-300">Vocabulary is still being prepared</p>
                                <p class="mt-1 text-[13px] text-gray-500">Enjoy the read, and check back in a few minutes for the word list.</p>
                            {:else if article.skippedSaved.length}
                                <p class="mt-2 text-[14px] text-gray-300">You already know these words</p>
                                <p class="mt-1 text-[13px] text-gray-500">
                                    Every advanced word we found here is in your collection: {article.skippedSaved.join(", ")}.
                                </p>
                            {:else}
                                <p class="mt-2 text-[14px] text-gray-300">No new vocabulary found</p>
                                <p class="mt-1 text-[13px] text-gray-500">This one is a lighter read. Enjoy it!</p>
                            {/if}
                        </div>
                    {/if}
                </section>
            {/if}
        </div>
    </main>
</div>
