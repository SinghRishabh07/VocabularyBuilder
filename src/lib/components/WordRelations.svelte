<script lang="ts">
    import { Loader } from "@lucide/svelte";

    let {
        synonyms = [],
        antonyms = [],
        loading = false,
        /** Chips open a Lookup search for that word */
        linkable = true,
        /** Show a note when nothing was found (otherwise render nothing) */
        showEmpty = false,
        max = 10,
    } = $props<{
        synonyms?: string[];
        antonyms?: string[];
        loading?: boolean;
        linkable?: boolean;
        showEmpty?: boolean;
        max?: number;
    }>();

    let groups = $derived(
        [
            { key: "synonyms", label: "Synonyms", words: synonyms.slice(0, max), tone: "syn" },
            { key: "antonyms", label: "Antonyms", words: antonyms.slice(0, max), tone: "ant" },
        ].filter((g) => g.words.length > 0),
    );

    function chipClass(tone: string) {
        const base =
            "inline-flex items-center rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors touch-manipulation";
        return tone === "syn"
            ? `${base} border-brand/20 bg-brand/[0.08] text-brand-bright ${linkable ? "hover:border-brand/40 hover:bg-brand/15" : ""}`
            : `${base} border-amber-500/20 bg-amber-500/[0.07] text-amber-200 ${linkable ? "hover:border-amber-500/40 hover:bg-amber-500/15" : ""}`;
    }
</script>

{#if loading}
    <p class="flex items-center gap-2 text-[12px] text-gray-500">
        <Loader size={14} class="animate-spin" aria-hidden="true" />
        Finding synonyms and antonyms…
    </p>
{:else if groups.length}
    <div class="space-y-3">
        {#each groups as g (g.key)}
            <div>
                <h4 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{g.label}</h4>
                <ul class="mt-1.5 flex flex-wrap gap-1.5" role="list">
                    {#each g.words as w (w)}
                        <li>
                            {#if linkable}
                                <a
                                    href={`/dashboard?q=${encodeURIComponent(w)}`}
                                    class={chipClass(g.tone)}
                                    title={`Look up “${w}”`}>{w}</a
                                >
                            {:else}
                                <span class={chipClass(g.tone)}>{w}</span>
                            {/if}
                        </li>
                    {/each}
                </ul>
            </div>
        {/each}
    </div>
{:else if showEmpty}
    <p class="text-[12px] text-gray-500">No synonyms or antonyms found for this word.</p>
{/if}
