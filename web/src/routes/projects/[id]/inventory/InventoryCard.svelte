<script lang="ts">
  // The card frame of the Inventory Browser's lists (components, systems,
  // protocols): an optional icon, the name with its badges, and the full
  // name below. Purely presentational: the card wrappers decide the badges.
  import type { Snippet } from "svelte";
  import Icon from "../../../../components/Icon.svelte";
  import type { ResolvedIcon } from "../../../../iconHelper";

  let {
    title,
    subtitle,
    icon,
    mono = false,
    selected = false,
    testid,
    onclick,
    badges,
  }: {
    title: string;
    subtitle?: string | null | undefined;
    icon?: ResolvedIcon | undefined;
    /** Identifiers set in mono (protocol names). */
    mono?: boolean;
    selected?: boolean;
    testid: string;
    onclick: () => void;
    badges: Snippet;
  } = $props();
</script>

<button
  type="button"
  class="w-full text-left border p-3 transition-colors {selected
    ? 'bg-base-200 border-primary/60 ring-1 ring-primary/40'
    : 'bg-base-100 border-base-300 hover:bg-base-200/60'}"
  {onclick}
  aria-pressed={selected}
  data-testid={testid}
>
  <div class="flex items-start gap-2">
    {#if icon}
      <span class="mt-0.5 shrink-0 text-base-content/80">
        <Icon {icon} width="16" height="16" />
      </span>
    {/if}
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="font-semibold text-sm truncate {mono ? 'font-mono' : ''}">
          {title}
        </span>
        {@render badges()}
      </div>
      {#if subtitle}
        <p class="mt-1 text-xs text-base-content/60 line-clamp-2">
          {subtitle}
        </p>
      {/if}
    </div>
  </div>
</button>
