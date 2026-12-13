<script lang="ts">
  // The card frame of the Inventory Browser's lists (components, systems,
  // protocols): an optional component icon (ComponentIcon, in its model
  // colour), the name with its badges, and the full name below. Purely
  // presentational: the card wrappers decide the badges.
  import type { Snippet } from "svelte";
  import ComponentIcon from "../../../../../components/ComponentIcon.svelte";

  let {
    title,
    subtitle,
    icon,
    color,
    mono = false,
    selected = false,
    testid,
    onclick,
    badges,
  }: {
    title: string;
    subtitle?: string | null | undefined;
    /** The model's icon name; omit for no icon (protocols). */
    icon?: string | null | undefined;
    color?: string | undefined;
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
    {#if icon !== undefined}
      <ComponentIcon {icon} {color} size="md" class="mt-0.5" />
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
