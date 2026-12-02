<script lang="ts">
  // Viewer section under Filters in the modeling inspector. Toggle +
  // sliders write straight into ModelingPage state (transient, not
  // persisted). These are view-only controls, so they stay available in
  // read-only projects.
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

<section data-testid="viewer-panel" aria-label="Viewer">
  <h3
    class="font-semibold text-sm mb-1 text-base-content/70 uppercase tracking-wide"
  >
    Viewer
  </h3>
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

    <div class="form-control w-full">
      <label class="label py-0" for="viewer-rotate-x">
        <span class="label-text text-xs">Tilt X</span>
        <span
          class="label-text-alt tabular-nums text-xs"
          data-testid="viewer-rotate-x-value"
        >
          {rotateX}°
        </span>
      </label>
      <input
        id="viewer-rotate-x"
        type="range"
        min="0"
        max="90"
        step="1"
        value={rotateX}
        oninput={(e) => (rotateX = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary"
        data-testid="viewer-rotate-x"
      />
    </div>

    <div class="form-control w-full">
      <label class="label py-0" for="viewer-rotate-z">
        <span class="label-text text-xs">Spin Z</span>
        <span
          class="label-text-alt tabular-nums text-xs"
          data-testid="viewer-rotate-z-value"
        >
          {rotateZ}°
        </span>
      </label>
      <input
        id="viewer-rotate-z"
        type="range"
        min="-90"
        max="90"
        step="1"
        value={rotateZ}
        oninput={(e) => (rotateZ = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary"
        data-testid="viewer-rotate-z"
      />
    </div>

    <div class="form-control w-full">
      <label class="label py-0" for="viewer-scale">
        <span class="label-text text-xs">Scale</span>
        <span
          class="label-text-alt tabular-nums text-xs"
          data-testid="viewer-scale-value"
        >
          {scale.toFixed(2)}
        </span>
      </label>
      <input
        id="viewer-scale"
        type="range"
        min="0.5"
        max="1.5"
        step="0.05"
        value={scale}
        oninput={(e) => (scale = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary"
        data-testid="viewer-scale"
      />
    </div>

    <div class="form-control w-full">
      <label class="label py-0" for="viewer-depth">
        <span class="label-text text-xs">Depth</span>
        <span
          class="label-text-alt tabular-nums text-xs"
          data-testid="viewer-depth-value"
        >
          {depth}px
        </span>
      </label>
      <input
        id="viewer-depth"
        type="range"
        min="0"
        max="10"
        step="1"
        value={depth}
        oninput={(e) => (depth = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary"
        data-testid="viewer-depth"
      />
    </div>
    <div class="form-control w-full">
      <label class="label py-0" for="viewer-opacity">
        <span class="label-text text-xs">Opacity</span>
        <span
          class="label-text-alt tabular-nums text-xs"
          data-testid="viewer-opacity-value"
        >
          {slabOpacity.toFixed(2)}
        </span>
      </label>
      <input
        id="viewer-opacity"
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={slabOpacity}
        oninput={(e) => (slabOpacity = Number(e.currentTarget.value))}
        disabled={!enabled}
        class="range range-xs range-primary"
        data-testid="viewer-opacity"
      />
    </div>
  </fieldset>
</section>
