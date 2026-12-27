<script lang="ts">
  import ToolbarToggle from "../../../../../components/ToolbarToggle.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import type { CinematicOptions } from "./cinematic";
  import ViewerPanel from "./ViewerPanel.svelte";

  let {
    cinematic,
    compact = false,
  }: { cinematic: CinematicOptions; compact?: boolean } = $props();
  const id = $props.id();
</script>

<div class="join">
  <ToolbarToggle
    label="Cinematic"
    title="Toggle cinematic mode for all diagrams"
    pressed={cinematic.enabled}
    ontoggle={() => (cinematic.enabled = !cinematic.enabled)}
    data-testid="toolbar-cinematic-toggle"
    iconOnly={compact}
  >
    {#snippet icon()}
      {#if compact}
        <Icon icon={builtin("video")} class="h-4 w-4" />
      {/if}
    {/snippet}
  </ToolbarToggle>
  <button
    type="button"
    class="btn btn-ghost btn-sm btn-square"
    title="Cinematic settings"
    aria-label="Cinematic settings"
    popovertarget={id}
  >
    <Icon icon={builtin("chevron-down")} class="h-3.5 w-3.5" />
  </button>
</div>

<div
  {id}
  popover="auto"
  class="bg-base-100 text-base-content border border-line p-4 shadow-(--shadow-overlay) w-80 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-1rem)] overflow-auto"
>
  <ViewerPanel
    bind:enabled={cinematic.enabled}
    bind:rotateX={cinematic.rotateX}
    bind:rotateZ={cinematic.rotateZ}
    bind:scale={cinematic.scale}
    bind:depth={cinematic.depth}
    bind:slabOpacity={cinematic.slabOpacity}
  />
</div>

<style>
  /* Use the native popover's implicit anchor where available. */
  [popover] {
    margin: auto;
  }
  @supports (position-area: bottom) {
    [popover] {
      inset: auto;
      margin: 4px;
      position-area: bottom center;
      justify-self: anchor-center;
      position-try-fallbacks: flip-block;
    }
  }
</style>
