<script lang="ts">
    import { Plus, Ellipsis, X } from "@lucide/svelte";
    import { afterNavigate, goto } from "$app/navigation";
    import { page } from "$app/state";
    import { activeNavItem, MORE_NAV, PRIMARY_NAV } from "$lib/navigation";

    let active = $derived(activeNavItem(page.url.pathname));
    let moreOpen = $state(false);

    // [Home, Collection] · Add Word · [Revise] · More
    let left = PRIMARY_NAV.slice(0, 2);
    let right = PRIMARY_NAV.slice(2);

    afterNavigate(() => {
        moreOpen = false;
    });

    function navItemClass(isActive: boolean) {
        const base =
            "flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 min-w-0 touch-manipulation transition-colors duration-200";
        return isActive ? `${base} text-brand` : `${base} text-gray-500 active:text-gray-300`;
    }

    function labelClass(isActive: boolean) {
        return `text-[10px] font-medium truncate max-w-full leading-tight ${
            isActive ? "text-brand" : "text-gray-500"
        }`;
    }

    function onKeydown(e: KeyboardEvent) {
        if (moreOpen && e.key === "Escape") moreOpen = false;
    }
</script>

<svelte:window onkeydown={onKeydown} />

<nav
    class="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-white/[0.06] bg-[#080b11]/92 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]"
    aria-label="Primary"
>
    <div class="mx-auto flex max-w-lg items-stretch justify-between px-1 pt-1">
        {#snippet navLink(item: (typeof PRIMARY_NAV)[number])}
            {@const isActive = active.href === item.href}
            <a href={item.href} class={navItemClass(isActive)} aria-current={isActive ? "page" : undefined}>
                <item.icon size={22} strokeWidth={isActive ? 2.25 : 2} />
                <span class={labelClass(isActive)}>{item.label}</span>
            </a>
        {/snippet}

        {#each left as item (item.href)}
            {@render navLink(item)}
        {/each}

        <button
            type="button"
            onclick={() => void goto("/dashboard?focus=search")}
            class={navItemClass(false)}
            aria-label="Add word — opens lookup"
        >
            <Plus size={22} strokeWidth={2} class="text-brand" aria-hidden="true" />
            <span class={labelClass(false)}>Add Word</span>
        </button>

        {#each right as item (item.href)}
            {@render navLink(item)}
        {/each}

        <button
            type="button"
            onclick={() => (moreOpen = true)}
            class={navItemClass(active.inMore || moreOpen)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-current={active.inMore ? "page" : undefined}
        >
            <span class="relative">
                <Ellipsis size={22} strokeWidth={active.inMore ? 2.25 : 2} aria-hidden="true" />
                {#if active.inMore}
                    <span class="absolute -top-0.5 -right-1 h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true"></span>
                {/if}
            </span>
            <span class={labelClass(active.inMore || moreOpen)}>More</span>
        </button>
    </div>
</nav>

{#if moreOpen}
    <div class="lg:hidden fixed inset-0 z-[60] flex flex-col justify-end" role="dialog" aria-modal="true" aria-label="More sections">
        <button
            type="button"
            class="animate-backdrop-in absolute inset-0 bg-black/55 backdrop-blur-[2px]"
            onclick={() => (moreOpen = false)}
            aria-label="Close menu"
        ></button>
        <div
            class="animate-sheet-enter relative max-h-[85dvh] overflow-y-auto rounded-t-2xl border-t border-white/[0.08] bg-[var(--surface-1)] px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,0.45)]"
        >
            <div class="mx-auto mb-2 h-1 w-10 rounded-full bg-white/15" aria-hidden="true"></div>
            <div class="flex items-center justify-between pb-1">
                <h2 class="text-[15px] font-semibold text-white">More</h2>
                <button
                    type="button"
                    onclick={() => (moreOpen = false)}
                    class="rounded-lg p-2 text-gray-500 transition hover:bg-white/[0.06] hover:text-gray-200"
                    aria-label="Close"
                >
                    <X size={18} strokeWidth={2} />
                </button>
            </div>

            {#each MORE_NAV as group (group.label)}
                <p class="mt-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">{group.label}</p>
                <ul class="grid grid-cols-2 gap-2" role="list">
                    {#each group.items as item (item.href)}
                        {@const isActive = active.href === item.href}
                        <li>
                            <a
                                href={item.href}
                                aria-current={isActive ? "page" : undefined}
                                class="flex h-full min-h-[4.25rem] flex-col justify-between gap-1.5 rounded-xl border p-3 transition-colors touch-manipulation {isActive
                                    ? 'border-brand/35 bg-brand/[0.1]'
                                    : 'border-white/[0.06] bg-white/[0.03] active:bg-white/[0.06]'}"
                            >
                                <item.icon size={18} strokeWidth={2} class={isActive ? "text-brand" : "text-gray-400"} />
                                <span>
                                    <span class="block text-[13px] font-semibold {isActive ? 'text-brand' : 'text-gray-100'}">{item.label}</span>
                                    {#if item.description}
                                        <span class="block text-[11px] leading-snug text-gray-500">{item.description}</span>
                                    {/if}
                                </span>
                            </a>
                        </li>
                    {/each}
                </ul>
            {/each}
        </div>
    </div>
{/if}
