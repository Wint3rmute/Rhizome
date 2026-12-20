<script lang="ts">
  // Edit mode's right pane: what the step highlights and on which view.
  // The search box finds instances and connections of the view's system;
  // ticking one highlights it, unticking removes it (a broken reference is
  // listed with the reason and can be unticked the same way). Change view
  // opens a picker; the step keeps its highlights so the author can review
  // the ones that no longer fit.
  import Modal from "../../../../../components/Modal.svelte";
  import type { HighlightCandidate, HighlightKind } from "./flowEdit";
  import {
    isTargetShown,
    missingReason,
    type ResolvedConnection,
    type ResolvedInstance,
  } from "./playback";

  let {
    targets,
    candidates,
    view,
    views,
    readonly,
    onToggle,
    onClear,
    onView,
  }: {
    /** The step's highlights, resolved against its view. */
    targets: readonly (ResolvedInstance | ResolvedConnection)[];
    /** Everything the step could highlight in its view's system. */
    candidates: readonly HighlightCandidate[];
    /** The step's view label (may name a missing view). */
    view: string | undefined;
    views: readonly string[];
    readonly: boolean;
    onToggle: (kind: HighlightKind, ref: string) => void;
    onClear: () => void;
    onView: (label: string) => void;
  } = $props();

  const RESULT_LIMIT = 30;

  let query = $state("");
  let highlighted = $derived(
    new Set(targets.map((target) => `${target.kind}:${target.ref}`)),
  );
  let results = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return [];
    return candidates
      .filter((candidate) => candidate.ref.toLowerCase().includes(needle))
      .slice(0, RESULT_LIMIT);
  });

  function kindOf(
    target: ResolvedInstance | ResolvedConnection,
  ): HighlightKind {
    return target.kind === "instance" ? "instances" : "connections";
  }

  function isOn(candidate: HighlightCandidate): boolean {
    const kind = candidate.kind === "instances" ? "instance" : "connection";
    return highlighted.has(`${kind}:${candidate.ref}`);
  }

  let picking = $state(false);
  let viewMissing = $derived(
    view !== undefined && view !== "" && !views.includes(view),
  );
</script>

<aside
  class="w-80 shrink-0 bg-base-100 border-l border-base-300 overflow-y-auto flex flex-col gap-4 p-4"
  aria-label="Highlights and view"
  data-testid="flow-highlight-pane"
>
  <section class="flex flex-col gap-2">
    <h2 class="font-semibold">Highlight</h2>
    <input
      type="search"
      class="input input-sm w-full"
      placeholder="Search instances and connections"
      aria-label="Search instances and connections"
      bind:value={query}
      disabled={readonly}
    />
    {#if query.trim() !== ""}
      {#if results.length === 0}
        <p class="text-sm text-base-content/70">Nothing matches.</p>
      {:else}
        <ul class="flex flex-col gap-1" data-testid="flow-highlight-results">
          {#each results as candidate (`${candidate.kind}:${candidate.ref}`)}
            <li>
              <label class="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  class="checkbox checkbox-sm"
                  checked={isOn(candidate)}
                  disabled={readonly}
                  onchange={() => onToggle(candidate.kind, candidate.ref)}
                />
                <code class="break-all">{candidate.ref}</code>
                <span class="text-xs text-base-content/50">
                  {candidate.kind === "instances" ? "instance" : "connection"}
                </span>
              </label>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </section>

  <section class="flex flex-col gap-2">
    <div class="flex items-center justify-between">
      <h2 class="font-semibold">Highlighted</h2>
      {#if !readonly}
        <button
          type="button"
          class="btn btn-xs"
          disabled={targets.length === 0}
          onclick={onClear}
        >
          Clear highlights
        </button>
      {/if}
    </div>
    {#if targets.length === 0}
      <p class="text-sm text-base-content/70">
        Nothing: the step shows the whole view.
        {#if !readonly}
          Click an instance or a connection on the canvas, or search above.
        {/if}
      </p>
    {:else}
      <ul class="flex flex-col gap-1" data-testid="flow-editor-highlights">
        {#each targets as target (`${target.kind}:${target.ref}`)}
          <li data-status={target.status}>
            <label class="flex items-start gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                class="checkbox checkbox-sm mt-0.5"
                checked
                disabled={readonly}
                onchange={() => onToggle(kindOf(target), target.ref)}
              />
              <span class="min-w-0">
                <code class="break-all">{target.ref}</code>
                {#if !isTargetShown(target)}
                  <span class="block text-xs text-warning-ink">
                    {missingReason(target)}
                  </span>
                {/if}
              </span>
            </label>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="flex flex-col gap-2">
    <h2 class="font-semibold">View</h2>
    <p class="text-sm" data-testid="flow-editor-view">
      {#if view === undefined || view === ""}
        <span class="text-warning-ink">No view yet.</span>
      {:else}
        <code>{view}</code>
        {#if viewMissing}
          <span class="block text-xs text-warning-ink">
            This view does not exist.
          </span>
        {/if}
      {/if}
    </p>
    {#if !readonly}
      <button type="button" class="btn btn-sm" onclick={() => (picking = true)}>
        Change view
      </button>
    {/if}
  </section>
</aside>

<Modal
  open={picking}
  onclose={() => (picking = false)}
  title="Change view"
  testid="flow-view-picker"
  width="md"
>
  <div class="py-4 flex flex-col gap-2">
    <p class="text-sm text-base-content/70">
      The step keeps its highlights; any that the new view cannot show are
      listed so you can remove them.
    </p>
    {#if views.length === 0}
      <p>This project has no views.</p>
    {:else}
      <ul class="menu w-full p-0">
        {#each views as label (label)}
          <li>
            <button
              type="button"
              class:menu-active={label === view}
              aria-current={label === view ? "true" : undefined}
              onclick={() => {
                picking = false;
                if (label !== view) onView(label);
              }}
            >
              {label}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</Modal>
