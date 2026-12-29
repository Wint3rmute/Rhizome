<script lang="ts">
  import type { Snippet } from "svelte";
  import AccordionItem from "../../../../../components/AccordionItem.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import {
    connectionRefKey,
    type ConnectionData,
  } from "../../../../../modelView";
  import type { Occurrence } from "./breakdown";

  interface Row {
    ref: ConnectionData["ref"];
    target: ConnectionData | undefined;
    node: Occurrence | undefined;
    shown: boolean;
    state: { icon: string; ink: string; word: string };
  }

  let {
    rows,
    keys,
    select,
    preview,
    remove,
    readonly,
    details: expand,
  }: {
    rows: Row[];
    keys: readonly string[];
    select: ((node: Occurrence) => void) | undefined;
    preview: ((node: Occurrence | undefined) => void) | undefined;
    remove: (node: Occurrence) => void;
    readonly: boolean;
    details: Snippet<[Row]> | undefined;
  } = $props();
  const group = $props.id();
  const sequence = $derived(
    rows.length > 1 && rows.every((r) => r.node?.reversed !== undefined),
  );
  const gap = $derived(rows.every((r) => !r.node?.onRoute));
  const columns =
    "[--timeline-col-start:3.1rem] [--timeline-col-end:minmax(0,1fr)]";
</script>

{#if rows.length > 1 && !sequence && rows[0]?.node}
  <p class="text-xs text-muted">
    {gap
      ? "Route gap"
      : rows.some((r) => !r.node?.onRoute)
        ? "Includes off-route connections"
        : "Parallel paths"} · listed in declaration order
  </p>
{/if}
<ol
  class={[
    "text-xs",
    sequence && "timeline timeline-vertical",
    expand &&
      !sequence &&
      "-mx-4 my-3 divide-y divide-line border-y border-line",
  ]}
  data-testid="realized-by-list"
>
  {#each rows as row, i (connectionRefKey(row.ref))}
    {const node = $derived(row.node)}
    {const problem = $derived(
      !row.target?.complete ||
        node?.onRoute === false ||
        node?.compatible === false,
    )}
    {const from = $derived(
      node ? keys[node.reversed ? node.to : node.from] : row.target?.from,
    )}
    {const to = $derived(
      node ? keys[node.reversed ? node.from : node.to] : row.target?.to,
    )}
    {const label = $derived(row.ref.label)}
    {#snippet marker()}
      {#if sequence}
        {#if i}<hr />{/if}
        <span class="timeline-start text-muted whitespace-nowrap me-2">
          Hop {i + 1}
        </span>
      {/if}
      <span
        class={[
          "timeline-middle",
          problem ? "text-warning-ink" : "text-success-ink",
        ]}
      >
        <Icon
          icon={builtin(
            problem ? "triangle-exclamation-point" : "circle-check",
          )}
          class="size-4"
        />
        <span class="sr-only">{row.state.word}</span>
      </span>
    {/snippet}
    {#snippet tail()}
      {#if sequence && i < rows.length - 1}<hr />{/if}
    {/snippet}
    {#snippet summary()}
      {#if expand && !sequence}
        <span class="sr-only">{row.state.word}</span>
      {/if}
      <span class="block font-mono font-medium wrap-anywhere">
        {expand ? keyWithinRoot(row.ref.scopePath + "/" + label) : label}
      </span>
      {#if from && to}
        <span class={["block text-muted wrap-anywhere", expand && "font-mono"]}>
          <span class="inline-block">{keyWithinRoot(from)} →</span>
          <span class="inline-block">{keyWithinRoot(to)}</span>
        </span>
      {/if}
      {#if node?.onRoute === false}<span class="block text-warning-ink">
          Off route
        </span>{/if}
      {#if node?.compatible === false}<span class="block text-warning-ink">
          Incompatible
        </span>{/if}
    {/snippet}
    {#if expand}
      <AccordionItem
        icon={row.state.icon}
        iconClass={row.state.ink}
        size="sm"
        accordion={group}
        testid="realized-by-row"
        class={sequence ? columns : ""}
        marker={sequence ? marker : undefined}
        {tail}
        {summary}
      >
        {#snippet details()}
          {@render expand(row)}
        {/snippet}
      </AccordionItem>
    {:else if node}
      <li
        class={sequence ? columns : "flex items-center"}
        data-testid="realized-by-row"
      >
        {@render marker()}
        <div
          class="timeline-end timeline-box flex items-center min-w-0 justify-self-stretch flex-1 p-0 my-1 ms-2"
        >
          <button
            type="button"
            class="min-w-0 flex-1 text-left p-2 enabled:hover:bg-(--accent-tint) focus-visible:bg-(--accent-tint)"
            onmouseenter={() => preview?.(node)}
            onmouseleave={() => preview?.(undefined)}
            onfocus={() => preview?.(node)}
            onblur={() => preview?.(undefined)}
            onclick={() => {
              preview?.(undefined);
              select?.(node);
            }}
          >
            {@render summary()}
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-xs btn-square text-muted hover:text-error-ink me-1"
            aria-label="Remove realization {label}"
            title="Remove from this realization"
            disabled={readonly}
            onclick={() => remove(node)}
          >
            <Icon icon={builtin("x")} class="size-4" />
          </button>
        </div>
        {@render tail()}
      </li>
    {/if}
  {/each}
</ol>

<style>
  .timeline :global(li > details) {
    grid-column: 3;
    grid-row: 2;
    min-width: 0;
  }
</style>
