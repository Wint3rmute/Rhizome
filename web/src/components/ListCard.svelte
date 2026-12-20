<script lang="ts">
  // A selectable card in a side pane's list (Inventory's components,
  // systems and protocols, the Flows list): an optional component icon (in
  // its model colour), the name with its badges, and a subtitle below. The
  // whole card is one target, a button (`onclick`) or a link (`href`).
  // `actions` (a ⋯ menu) sit inside the frame at the top right, beside that
  // target rather than in it, so a button never nests in a button or link.
  // Purely presentational: callers decide the badges and actions.
  import type { Snippet } from "svelte";
  import type { ResolvedPathname } from "$app/types";
  import ComponentIcon from "./ComponentIcon.svelte";

  let {
    title,
    subtitle,
    icon,
    color,
    mono = false,
    selected = false,
    testid,
    onclick,
    href,
    badges,
    actions,
  }: {
    title: string;
    subtitle?: string | null | undefined;
    /** The model's icon name; omit for no icon (protocols, Flows). */
    icon?: string | null | undefined;
    color?: string | undefined;
    /** Identifiers set in mono (protocol names). */
    mono?: boolean;
    selected?: boolean;
    testid: string;
    /** Makes the card a button. */
    onclick?: (() => void) | undefined;
    /** Makes the card a link instead (`aria-current` marks the selected one). */
    href?: ResolvedPathname | undefined;
    badges?: Snippet | undefined;
    /** Controls inside the card's top-right corner. */
    actions?: Snippet | undefined;
  } = $props();
</script>

{#snippet body()}
  <div class="flex items-start gap-2">
    {#if icon !== undefined}
      <ComponentIcon {icon} {color} size="md" class="mt-0.5" />
    {/if}
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="font-semibold text-sm truncate {mono ? 'font-mono' : ''}">
          {title}
        </span>
        {@render badges?.()}
      </div>
      {#if subtitle}
        <p class="mt-1 text-xs text-base-content/60 line-clamp-2">
          {subtitle}
        </p>
      {/if}
    </div>
  </div>
{/snippet}

<div
  class="relative border transition-colors {selected
    ? 'bg-base-200 border-primary/60 ring-1 ring-primary/40'
    : 'bg-base-100 border-base-300 hover:bg-base-200/60'}"
>
  {#if href !== undefined}
    <a
      {href}
      class="block w-full text-left p-3 {actions ? 'pr-10' : ''}"
      aria-current={selected ? "page" : undefined}
      data-testid={testid}
    >
      {@render body()}
    </a>
  {:else}
    <button
      type="button"
      class="block w-full text-left p-3 {actions ? 'pr-10' : ''}"
      {onclick}
      aria-pressed={selected}
      data-testid={testid}
    >
      {@render body()}
    </button>
  {/if}
  {#if actions}
    <div class="absolute top-2 right-2">{@render actions()}</div>
  {/if}
</div>
