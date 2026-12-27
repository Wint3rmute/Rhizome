<script lang="ts">
  import { on } from "svelte/events";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import type { CinematicOptions } from "./cinematic";

  let { cinematic }: { cinematic: CinematicOptions } = $props();
  const id = $props.id();
  let expanded = $state(false);
  let footer: HTMLDivElement;
  let trigger: HTMLButtonElement;

  // Escape closes the controls before the drawer or the flow itself.
  $effect(() => {
    if (!expanded) return;
    return on(footer, "keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      expanded = false;
      trigger.focus();
    });
  });
</script>

<div
  bind:this={footer}
  class="shrink-0 flex flex-col max-h-[45%] border-t border-line bg-base-100 px-3 py-1.5"
>
  <div class="flex shrink-0 items-center gap-1">
    <label class="label text-sm flex-1 gap-2 cursor-pointer">
      <input
        type="checkbox"
        class="toggle toggle-sm"
        data-testid="viewer-cinematic-toggle"
        bind:checked={cinematic.enabled}
      />
      Cinematic mode
    </label>
    <button
      bind:this={trigger}
      type="button"
      class="btn btn-ghost btn-sm btn-square"
      title="Cinematic settings"
      aria-label="Cinematic settings"
      aria-controls={id}
      aria-expanded={expanded}
      onclick={() => (expanded = !expanded)}
    >
      <Icon
        icon={builtin("chevron-up")}
        class="h-4 w-4 {expanded ? 'rotate-180' : ''}"
      />
    </button>
  </div>
  <fieldset
    {id}
    data-testid="viewer-panel"
    aria-label="Cinematic settings"
    hidden={!expanded}
    disabled={!cinematic.enabled}
    class="min-h-0 min-w-0 overflow-y-auto py-2"
  >
    <!-- One grid for all sliders: the label and value columns share a fixed
         width, so every track starts and ends at the same x position. -->
    <div
      class="grid grid-cols-[max-content_1fr_2.75rem] items-center gap-x-2 gap-y-3"
    >
      <label class="label text-xs" for="viewer-rotate-x">Tilt X</label>
      <input
        id="viewer-rotate-x"
        type="range"
        min="0"
        max="90"
        step="1"
        value={cinematic.rotateX}
        oninput={(e) => (cinematic.rotateX = Number(e.currentTarget.value))}
        class="range range-xs range-primary w-full"
        data-testid="viewer-rotate-x"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-rotate-x-value"
      >
        {cinematic.rotateX}°
      </span>

      <label class="label text-xs" for="viewer-rotate-z">Spin Z</label>
      <input
        id="viewer-rotate-z"
        type="range"
        min="-90"
        max="90"
        step="1"
        value={cinematic.rotateZ}
        oninput={(e) => (cinematic.rotateZ = Number(e.currentTarget.value))}
        class="range range-xs range-primary w-full"
        data-testid="viewer-rotate-z"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-rotate-z-value"
      >
        {cinematic.rotateZ}°
      </span>

      <label class="label text-xs" for="viewer-scale">Scale</label>
      <input
        id="viewer-scale"
        type="range"
        min="0.5"
        max="1.5"
        step="0.05"
        value={cinematic.scale}
        oninput={(e) => (cinematic.scale = Number(e.currentTarget.value))}
        class="range range-xs range-primary w-full"
        data-testid="viewer-scale"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-scale-value"
      >
        {cinematic.scale.toFixed(2)}
      </span>

      <label class="label text-xs" for="viewer-depth">Depth</label>
      <input
        id="viewer-depth"
        type="range"
        min="0"
        max="10"
        step="1"
        value={cinematic.depth}
        oninput={(e) => (cinematic.depth = Number(e.currentTarget.value))}
        class="range range-xs range-primary w-full"
        data-testid="viewer-depth"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-depth-value"
      >
        {cinematic.depth}px
      </span>
      <label class="label text-xs" for="viewer-opacity">Opacity</label>
      <input
        id="viewer-opacity"
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={cinematic.slabOpacity}
        oninput={(e) => (cinematic.slabOpacity = Number(e.currentTarget.value))}
        class="range range-xs range-primary w-full"
        data-testid="viewer-opacity"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-opacity-value"
      >
        {cinematic.slabOpacity.toFixed(2)}
      </span>
    </div>
  </fieldset>
</div>
