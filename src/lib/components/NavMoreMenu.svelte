<script lang="ts">
    import { ChevronDown, Ellipsis } from "@lucide/svelte";
    import { afterNavigate } from "$app/navigation";
    import { MORE_NAV } from "$lib/navigation";

    /** Desktop "More" dropdown. Highlighted when the current page lives in it. */
    let { activeHref = null, active = false } = $props<{
        activeHref?: string | null;
        active?: boolean;
    }>();

    let open = $state(false);
    let root: HTMLDivElement | null = $state(null);
    let button: HTMLButtonElement | null = $state(null);

    afterNavigate(() => {
        open = false;
    });

    function onWindowClick(e: MouseEvent) {
        if (open && root && !root.contains(e.target as Node)) open = false;
    }

    function onKeydown(e: KeyboardEvent) {
        if (open && e.key === "Escape") {
            open = false;
            button?.focus();
        }
    }

    function itemClass(isActive: boolean) {
        const base =
            "flex items-start gap-3 rounded-lg px-2.5 py-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/50";
        return isActive
            ? `${base} bg-brand/10 text-brand`
            : `${base} text-gray-300 hover:bg-white/[0.05] hover:text-white`;
    }
</script>

<svelte:window onclick={onWindowClick} onkeydown={onKeydown} />

<div class="relative" bind:this={root}>
    <button
        type="button"
        bind:this={button}
        onclick={() => (open = !open)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-current={active ? "page" : undefined}
        class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-200 {active ||
        open
            ? 'bg-brand/10 text-brand'
            : 'text-gray-400 hover:bg-white/[0.04] hover:text-gray-200'}"
    >
        <Ellipsis size={14} strokeWidth={2} aria-hidden="true" />
        More
        <ChevronDown
            size={13}
            strokeWidth={2}
            class="transition-transform duration-200 {open ? 'rotate-180' : ''}"
            aria-hidden="true"
        />
    </button>

    {#if open}
        <div
            class="absolute left-1/2 top-[calc(100%+0.5rem)] z-50 w-[19rem] -translate-x-1/2 rounded-xl border border-white/[0.08] bg-[var(--surface-1)] p-2 shadow-[0_16px_40px_rgba(0,0,0,0.5)]"
            role="menu"
        >
            {#each MORE_NAV as group, gi (group.label)}
                <p
                    class="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-600 {gi > 0
                        ? 'mt-2 border-t border-white/[0.05] pt-2.5'
                        : 'pt-1'}"
                >
                    {group.label}
                </p>
                {#each group.items as item (item.href)}
                    {@const isActive = activeHref === item.href}
                    <a
                        href={item.href}
                        role="menuitem"
                        class={itemClass(isActive)}
                        aria-current={isActive ? "page" : undefined}
                    >
                        <item.icon size={16} strokeWidth={2} class="mt-0.5 shrink-0 {isActive ? 'text-brand' : 'text-gray-500'}" />
                        <span class="min-w-0">
                            <span class="block text-[13px] font-medium">{item.label}</span>
                            {#if item.description}
                                <span class="block text-[11px] text-gray-500">{item.description}</span>
                            {/if}
                        </span>
                    </a>
                {/each}
            {/each}
        </div>
    {/if}
</div>
