<script lang="ts">
  // Viewer section under Filters in the modeling inspector. Toggle +
  // sliders write straight into ModelingPage state (transient, not
  // persisted). These are view-only controls, so they stay available in
  // read-only projects.
  import PanelSection from "../../../../../components/PanelSection.svelte";
  let {
    enabled = $bindable(false),
    rotateX = $bindable(45),
    rotateZ = $bindable(45),
    scale = $bindable(1),
    depth = $bindable(5),
    slabOpacity = $bindable(0.15),
  }: {
    enabled: boolean;
    rotateX: number;
    rotateZ: number;
    scale: number;
    depth: number;
    slabOpacity: number;
  } = $props();
</script>

<PanelSection title="Viewer" data-testid="viewer-panel" aria-label="Viewer">
  <fieldset class="fieldset p-0 flex flex-col gap-3">
    <label class="flex items-center justify-between gap-2 text-xs">
      <span class="fieldset-label">Cinematic mode</span>
      <input
        type="checkbox"
        class="toggle toggle-sm"
        data-testid="viewer-cinematic-toggle"
        bind:checked={enabled}
      />
    </label>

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
        value={rotateX}
        oninput={(e) => (rotateX = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary w-full"
        data-testid="viewer-rotate-x"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-rotate-x-value"
      >
        {rotateX}°
      </span>

      <label class="label text-xs" for="viewer-rotate-z">Spin Z</label>
      <input
        id="viewer-rotate-z"
        type="range"
        min="-90"
        max="90"
        step="1"
        value={rotateZ}
        oninput={(e) => (rotateZ = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary w-full"
        data-testid="viewer-rotate-z"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-rotate-z-value"
      >
        {rotateZ}°
      </span>

      <label class="label text-xs" for="viewer-scale">Scale</label>
      <input
        id="viewer-scale"
        type="range"
        min="0.5"
        max="1.5"
        step="0.05"
        value={scale}
        oninput={(e) => (scale = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary w-full"
        data-testid="viewer-scale"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-scale-value"
      >
        {scale.toFixed(2)}
      </span>

      <label class="label text-xs" for="viewer-depth">Depth</label>
      <input
        id="viewer-depth"
        type="range"
        min="0"
        max="10"
        step="1"
        value={depth}
        oninput={(e) => (depth = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary w-full"
        data-testid="viewer-depth"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-depth-value"
      >
        {depth}px
      </span>
      <label class="label text-xs" for="viewer-opacity">Opacity</label>
      <input
        id="viewer-opacity"
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={slabOpacity}
        oninput={(e) => (slabOpacity = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary w-full"
        data-testid="viewer-opacity"
      />
      <span
        class="label tabular-nums text-xs justify-end"
        data-testid="viewer-opacity-value"
      >
        {slabOpacity.toFixed(2)}
      </span>
    </div>
  </fieldset>
</PanelSection>
