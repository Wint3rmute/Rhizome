<script lang="ts" generics="T extends string">
  // A row of underline tabs (Tabs README). A `Delete` tab reads in the
  // error colour, so the destructive one is told apart before it is opened.
  let {
    tabs,
    active = $bindable(),
    label,
    count,
    class: extraClass = "",
  }: {
    tabs: readonly T[];
    active: T;
    /** The tablist's accessible name. */
    label: string;
    /** A count shown after a tab's name, e.g. "Ports(3)"; none when undefined. */
    count?: (tab: T) => number | undefined;
    class?: string;
  } = $props();
</script>

<div
  class="tabs tabs-border tabs-sm [--tab-height:1.25rem] overflow-x-auto flex-nowrap {extraClass}"
  role="tablist"
  aria-label={label}
>
  {#each tabs as tab (tab)}
    <button
      type="button"
      role="tab"
      aria-selected={active === tab}
      class="tab shrink-0 whitespace-nowrap {active === tab
        ? 'tab-active'
        : ''} {tab === 'Delete' ? 'text-error-ink' : ''}"
      onclick={() => (active = tab)}
    >
      {tab}{#if count?.(tab) !== undefined}({count?.(tab)}){/if}
    </button>
  {/each}
</div>
