<script lang="ts">
  // Edit mode's right pane: what the step highlights and on which view.
  // The search box finds instances and connections of the view's system;
  // ticking one highlights it, unticking removes it (a broken reference is
  // listed with the reason and can be unticked the same way). Change view
  // opens a picker whose search box takes focus at once; the step keeps its
  // highlights so the author can review the ones that no longer fit.
  import Combobox from "../../../../../components/Combobox.svelte";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import Modal from "../../../../../components/Modal.svelte";
  import PanelSection from "../../../../../components/PanelSection.svelte";
  import {
    clampStepZoom,
    STEP_ZOOM_MAX,
    STEP_ZOOM_MIN,
    type HighlightCandidate,
    type HighlightKind,
  } from "./flowEdit";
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
    zoom,
    onZoom,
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
    /** The step's camera zoom (1 is fit to screen). */
    zoom: number;
    /** `commit` false while the slider moves (a preview), true on release. */
    onZoom: (value: number, commit: boolean) => void;
  } = $props();

  const RESULT_LIMIT = 30;

  let query = $state("");

  // The zoom slider runs on a log scale, so 0.5x to 1x gets as much travel
  // as 1x to 2x, and 2x to 4x.
  const ZOOM_LOG_MIN = Math.log2(STEP_ZOOM_MIN);
  const ZOOM_LOG_MAX = Math.log2(STEP_ZOOM_MAX);
  function zoomFromSlider(value: string): number {
    return clampStepZoom(2 ** Number(value));
  }

  let viewQuery = $state("");
  let viewMatches = $derived.by(() => {
    const needle = viewQuery.trim().toLowerCase();
    return needle === ""
      ? views
      : views.filter((label) => label.toLowerCase().includes(needle));
  });

  // The dialog's search box: focused as soon as it mounts, so the author
  // can type a view's name straight after clicking Change view.
  let viewSearch = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (picking && viewSearch) viewSearch.focus();
  });

  function openPicker(): void {
    viewQuery = "";
    picking = true;
  }

  function pickView(label: string): void {
    picking = false;
    if (label !== view) onView(label);
  }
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

<div
  class="flex-1 min-h-0 overflow-y-auto p-3"
  data-testid="flow-highlight-pane"
>
  <PanelSection title="Highlight">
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
        <p class="text-sm text-base-content/70 mt-2">Nothing matches.</p>
      {:else}
        <ul
          class="flex flex-col gap-1 mt-2"
          data-testid="flow-highlight-results"
        >
          {#each results as candidate (`${candidate.kind}:${candidate.ref}`)}
            <li>
              <label class="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  class="checkbox checkbox-sm"
                  aria-label={candidate.ref}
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
  </PanelSection>

  <PanelSection title="Highlighted" divided>
    {#snippet actions()}
      {#if !readonly}
        <button
          type="button"
          class="btn btn-ghost btn-xs"
          disabled={targets.length === 0}
          onclick={onClear}
        >
          Clear highlights
        </button>
      {/if}
    {/snippet}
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
                aria-label={target.ref}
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
  </PanelSection>

  <PanelSection title="View" divided>
    {#snippet actions()}
      {#if !readonly}
        <button type="button" class="btn btn-ghost btn-xs" onclick={openPicker}>
          Change view
        </button>
      {/if}
    {/snippet}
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

    <div class="mt-3 flex flex-col gap-1">
      <div class="flex items-center justify-between gap-2">
        <label for="flow-step-zoom" class="text-sm">Zoom</label>
        <span class="flex items-center gap-1">
          <output
            for="flow-step-zoom"
            class="font-mono text-xs tabular-nums"
            data-testid="flow-step-zoom-value"
          >
            {zoom.toFixed(1)}x
          </output>
          {#if !readonly && zoom !== 1}
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              onclick={() => onZoom(1, true)}
            >
              Reset
            </button>
          {/if}
        </span>
      </div>
      <input
        id="flow-step-zoom"
        type="range"
        class="range range-xs w-full"
        min={ZOOM_LOG_MIN}
        max={ZOOM_LOG_MAX}
        step="0.01"
        value={Math.log2(zoom)}
        disabled={readonly}
        aria-valuetext="{zoom.toFixed(1)}x"
        oninput={(event) =>
          onZoom(zoomFromSlider(event.currentTarget.value), false)}
        onchange={(event) =>
          onZoom(zoomFromSlider(event.currentTarget.value), true)}
      />
      <p class="text-xs text-base-content/60">
        1.0x fits the step to the screen.
      </p>
    </div>
  </PanelSection>
</div>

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
    {:else if picking}
      <!-- Mounted with the dialog and focused at once, which opens the
           list of every view; typing narrows it, Enter takes the first
           match. -->
      <Combobox
        id="flow-view-search"
        items={viewMatches}
        key={(label) => label}
        bind:value={viewQuery}
        placeholder="Search views"
        aria-label="Search views"
        bind:input={viewSearch}
        autoHighlight
        listLabel="Views"
        listTestid="flow-view-options"
        onpick={pickView}
      >
        {#snippet option(label)}
          <span class="flex-1 truncate font-mono text-xs">{label}</span>
          {#if label === view}
            <span class="text-xs text-muted">current</span>
          {/if}
        {/snippet}
        {#snippet empty()}
          <EmptyHint>No view matches “{viewQuery}”.</EmptyHint>
        {/snippet}
      </Combobox>
    {/if}
  </div>
</Modal>
