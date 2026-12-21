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
  } from "../../../../../shortcuts/registry";

  // Hints and aria-keyshortcuts come from the shortcut registry, the same
  // entries the page's key handler matches on.
  const COMPONENT = "modeling.new-component";
  const NOTE = "modeling.new-note";
  const GRID = "modeling.toggle-grid";
  const FILL = "modeling.zoom-to-fill";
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
    /** The app-wide cinematic mode. Omit to hide the toggle. */
    cinematic?: boolean | undefined;
  }

  let {
    snapEnabled = $bindable(undefined),
    snapActive = false,
    snapGridSize = $bindable(undefined),
    snapGridSizeOptions,
    gridVisible = $bindable(true),
    autoLayoutRunning = false,
    onautolayout,
    onzoomtofill,
    onaddcomponent,
    onaddannotation,
    threadsVisible = $bindable(undefined),
    cinematic = $bindable(undefined),
  }: Props = $props();

  // Snap controls show only when the caller opts into snapping by passing
  // both the toggle state and the size choices (modeling). Explore and
  // inventory omit them and get the minimal toolbar.
  let showSnap = $derived(
    snapEnabled !== undefined &&
      snapGridSize !== undefined &&
      snapGridSizeOptions !== undefined,
  );
</script>

<Toolbar
  label="Diagram tools"
  data-testid="diagram-toolbar"
  data-tour={TOUR_TARGETS.diagramToolbar}
  class="absolute top-2 left-1/2 w-max -translate-x-1/2 z-10"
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
      title="Add a new component to the model ({shortcutHint(COMPONENT)})"
      aria-keyshortcuts={ariaKeyShortcuts(COMPONENT)}
    >
      + Component
      <Kbd shortcut={COMPONENT} />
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
      class="btn btn-ghost btn-sm {autoLayoutRunning ? 'animate-pulse' : ''}"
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
    shortcut={GRID}
    ontoggle={() => (gridVisible = !gridVisible)}
  />
  {#if threadsVisible !== undefined}
    <ToolbarToggle
      label="Threads"
      pressed={threadsVisible}
      title="Show the discussion threads pinned on this view"
      ontoggle={() => (threadsVisible = !threadsVisible)}
    />
  {/if}
  {#if cinematic !== undefined}
    <ToolbarToggle
      label="Cinematic"
      pressed={cinematic}
      title="Toggle cinematic mode - tilts every diagram"
      ontoggle={() => (cinematic = !cinematic)}
      data-testid="toolbar-cinematic-toggle"
    />
  {/if}
  <button
    onclick={onzoomtofill}
    class="btn btn-ghost btn-sm"
    title="Zoom and pan to fit the whole diagram - useful for screenshots ({shortcutHint(
      FILL,
    )})"
    aria-keyshortcuts={ariaKeyShortcuts(FILL)}
  >
    Zoom to fill
    <Kbd shortcut={FILL} />
  </button>
</Toolbar>
