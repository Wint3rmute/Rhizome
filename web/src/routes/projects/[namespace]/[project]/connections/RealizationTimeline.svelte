<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import type { Occurrence } from "./breakdown";

  let {
    steps,
    keys,
    select,
    preview,
    remove,
    readonly,
    details,
  }: {
    steps: Occurrence[];
    keys: readonly string[];
    select: (node: Occurrence) => void;
    preview: ((node: Occurrence | undefined) => void) | undefined;
    remove: (node: Occurrence) => void;
    readonly: boolean;
    details: Snippet<[Occurrence]> | undefined;
  } = $props();
  const group = $props.id();
  const sequence = $derived(
    steps.length > 1 && steps.every((n) => n.reversed !== undefined),
  );
  const gap = $derived(steps.every((n) => !n.onRoute));
</script>

{#if steps.length > 1 && !sequence}
  <p class="text-xs text-muted">
    {gap
      ? "Route gap"
      : steps.some((n) => !n.onRoute)
        ? "Includes off-route connections"
        : "Parallel paths"} · listed in declaration order
  </p>
{/if}
<ol
  class={["text-xs", sequence && "timeline timeline-vertical"]}
  data-testid="realized-by-list"
>
  {#each steps as node, i (node.id)}
    {const problem = $derived(
      !node.entry.complete || !node.onRoute || node.compatible === false,
    )}
    {const from = $derived(node.reversed ? node.to : node.from)}
    {const to = $derived(node.reversed ? node.from : node.to)}
    {const label = $derived(node.entry.ref.label)}
    <li
      class={sequence
        ? "[--timeline-col-start:3.1rem] [--timeline-col-end:minmax(0,1fr)]"
        : "flex items-center"}
      data-testid="realized-by-row"
    >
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
        <span class="sr-only">
          {node.entry.complete ? "Complete" : "Incomplete"}
        </span>
      </span>
      <div
        class="timeline-end timeline-box flex items-center min-w-0 justify-self-stretch flex-1 p-0 my-1 ms-2"
      >
        {#snippet summary()}
          <span class="block font-mono font-medium wrap-anywhere">{label}</span>
          <span class="block text-muted wrap-anywhere">
            {keyWithinRoot(keys[from] ?? "")} → {keyWithinRoot(keys[to] ?? "")}
          </span>
          {#if !node.onRoute}<span class="block text-warning-ink">
              Off route
            </span>{/if}
          {#if node.compatible === false}<span class="block text-warning-ink">
              Incompatible
            </span>{/if}
        {/snippet}
        {#if details}
          <details name={group} class="min-w-0 flex-1 p-2">
            <summary class="cursor-pointer">{@render summary()}</summary>
            <div class="space-y-2 pt-2">{@render details(node)}</div>
          </details>
        {:else}
          <button
            type="button"
            class="min-w-0 flex-1 text-left p-2 enabled:hover:bg-(--accent-tint) focus-visible:bg-(--accent-tint)"
            onmouseenter={() => preview?.(node)}
            onmouseleave={() => preview?.(undefined)}
            onfocus={() => preview?.(node)}
            onblur={() => preview?.(undefined)}
            onclick={() => {
              preview?.(undefined);
              select(node);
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
        {/if}
      </div>
      {#if sequence && i < steps.length - 1}<hr />{/if}
    </li>
  {/each}
</ol>
