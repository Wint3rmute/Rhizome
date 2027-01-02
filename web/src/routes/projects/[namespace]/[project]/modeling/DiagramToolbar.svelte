<script lang="ts">
  // The floating toolbar at the top-centre of the diagrams canvas.
  // Deliberately has zero dependency on ViewEditorState/KeyboardState/
  // Persisted.svelte — every bit of state it needs is passed in as a prop
  // (bindable where the toolbar itself can change it) and every action is
  // a callback prop, so it can be rendered standalone (e.g. in a Storybook
  // story) without any of ModelingPage.svelte's canvas/persistence machinery.
  import Kbd from "../../../../../components/Kbd.svelte";
  import ToolbarToggle from "../../../../../components/ToolbarToggle.svelte";
  import Toolbar from "../../../../../components/Toolbar.svelte";
  import { TOUR_TARGETS } from "../../../../../tour/tourTargets";
  import {
    ariaKeyShortcuts,
    shortcutHint,
    type ShortcutId,
  } from "../../../../../shortcuts/registry";

  // Hints and aria-keyshortcuts come from the shortcut registry, the same
  // entries the page's key handler matches on.
  const NOTE = "modeling.new-note";
  interface Props {
    /** Whether snapping is toggled on. Omit for the minimal toolbar (explore/inventory), which hides snap controls. */
    snapEnabled?: boolean;
    /** Whether snapping is actually in effect right now (toggle OR a live modifier-key override) — purely for the swap state and the button's highlighted state. */
    snapActive?: boolean;
    /** Currently selected snap grid size, in world units. */
    snapGridSize?: number;
    /** Choices offered by the snap grid size dropdown. Omit to hide snap controls. */
    snapGridSizeOptions?: readonly number[];
    /** Whether the background grid is drawn. */
    gridVisible: boolean;
    /** Registry shortcut shown on the Grid toggle (defaults to Modeling). */
    gridShortcut?: ShortcutId;
    /** Registry shortcut shown on the Zoom to fill button (defaults to Modeling). */
    zoomToFillShortcut?: ShortcutId;
    /** Whether an auto-layout pass is currently running (disables/pulses the button). */
    autoLayoutRunning?: boolean;
    /** Omit to hide the Auto Layout button (minimal toolbar). */
    onautolayout?: (() => void) | undefined;
    onzoomtofill: () => void;
    onaddcomponent?: (() => void) | undefined;
    onaddannotation?: (() => void) | undefined;
    /** Whether thread pins show. Omit to hide the
     * toggle (folder mode has no threads). */
    threadsVisible?: boolean | undefined;
    /** Whether diagnostic badges show. Omit to hide the toggle. Hovering still works with the badges hidden. */
    badgesVisible?: boolean | undefined;
  }

  let {
    snapEnabled = $bindable(undefined),
    snapActive = false,
    snapGridSize = $bindable(undefined),
    snapGridSizeOptions,
    gridVisible = $bindable(true),
    gridShortcut = "modeling.toggle-grid",
    zoomToFillShortcut = "modeling.zoom-to-fill",
    autoLayoutRunning = false,
    onautolayout,
    onzoomtofill,
    onaddcomponent,
    onaddannotation,
    threadsVisible = $bindable(undefined),
    badgesVisible = $bindable(undefined),
  }: Props = $props();

  // Snap controls show only when the caller opts into snapping by passing
  // both the toggle state and the size choices (modeling). Explore and
  // inventory omit them and get the minimal toolbar.
  let showSnap = $derived(
    snapEnabled !== undefined &&
      snapGridSize !== undefined &&
      snapGridSizeOptions !== undefined,
  );
  // Only the full toolbar needs the 840px/720px tightening; the compact
  // toolbar (Grid, optional Diagnostics, and Zoom to fill) fits with its shortcut hints even
  // when both sidebars narrow the preview pane below 720px.
  let isMinimal = $derived(
    !showSnap &&
      !onaddcomponent &&
      !onaddannotation &&
      !onautolayout &&
      threadsVisible === undefined,
  );
</script>

<Toolbar
  label="Diagram tools"
  data-testid="diagram-toolbar"
  data-tour={TOUR_TARGETS.diagramToolbar}
  class="absolute top-2 left-1/2 w-max max-w-[calc(100%-1rem)] whitespace-nowrap flex-wrap justify-center h-auto [&>*]:h-[38px] {isMinimal
    ? '@max-[260px]:[&_kbd]:hidden'
    : '@max-[840px]:[&_.btn]:px-1.5 @max-[720px]:[&_kbd]:hidden'} -translate-x-1/2 z-10"
>
  {#if showSnap}
    <div class="join">
      <ToolbarToggle
        label="Snap"
        pressed={snapActive}
        title="Snap dragging/resizing to a {snapGridSize}-unit grid"
        ontoggle={() => (snapEnabled = !snapEnabled)}
      />
      <select
        bind:value={snapGridSize}
        class="select select-sm w-20"
        title="Snap grid size, in world units"
        aria-label="Snap grid size"
      >
        {#each snapGridSizeOptions as option (option)}
          <option value={option}>{option}</option>
        {/each}
      </select>
    </div>
  {/if}
  {#if onaddcomponent}
    <button
      onclick={onaddcomponent}
      class="btn btn-ghost btn-sm"
      title="Add a new component to the model"
    >
      + Component
    </button>
  {/if}
  {#if onaddannotation}
    <button
      onclick={onaddannotation}
      class="btn btn-ghost btn-sm"
      title="Add a text annotation to the canvas ({shortcutHint(NOTE)})"
      aria-keyshortcuts={ariaKeyShortcuts(NOTE)}
    >
      + Note
      <Kbd shortcut={NOTE} />
    </button>
  {/if}
  {#if onautolayout}
    <button
      onclick={onautolayout}
      disabled={autoLayoutRunning}
      class="btn btn-ghost btn-sm {autoLayoutRunning
        ? 'animate-pulse motion-reduce:animate-none'
        : ''}"
      style="cursor: {autoLayoutRunning ? 'wait' : 'pointer'}"
      title="Auto-arrange the selection (or all top-level nodes, if nothing is selected) using force-directed layout"
    >
      Auto layout
    </button>
  {/if}
  <ToolbarToggle
    label="Grid"
    pressed={gridVisible}
    title="Toggle background grid visibility - nice for screenshots"
    shortcut={gridShortcut}
    ontoggle={() => (gridVisible = !gridVisible)}
  />
  {#if badgesVisible !== undefined}
    <ToolbarToggle
      label="Diagnostics"
      title="Show warning badges on components in all diagrams"
      pressed={badgesVisible}
      ontoggle={() => (badgesVisible = !badgesVisible)}
    />
  {/if}
  {#if threadsVisible !== undefined}
    <ToolbarToggle
      label="Threads"
      pressed={threadsVisible}
      title="Show the discussion threads pinned on this view"
      ontoggle={() => (threadsVisible = !threadsVisible)}
    />
  {/if}
  <button
    onclick={onzoomtofill}
    class="btn btn-ghost btn-sm"
    title="Zoom and pan to fit the whole diagram - useful for screenshots ({shortcutHint(
      zoomToFillShortcut,
    )})"
    aria-keyshortcuts={ariaKeyShortcuts(zoomToFillShortcut)}
  >
    Zoom to fill
    <Kbd shortcut={zoomToFillShortcut} />
  </button>
</Toolbar>
