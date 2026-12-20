<script lang="ts">
  import type { ViewOverlay } from "./transition.svelte";
  // Presents a DiagramScene with the shared camera/scene tween. Hosts hand
  // over the scene they want on screen plus a stable `viewKey` for the view
  // being shown; when the key changes, the stage tweens from the currently
  // displayed scene to the new one (the Settings transition time, honoring prefers-reduced-motion).
  // The same key re-supplied (e.g. an async layout resolving for the view
  // already on screen) is a cut, never a re-tween.
  //
  // This is the single home of the present loop that DiagramViewer and the
  // book-example embed used to duplicate; hosts keep chrome, empty/crash
  // states, and hover/navigation callbacks.
  import { untrack, type Snippet } from "svelte";
  import { getTransitionMs } from "../../../../../TransitionState.svelte";
  import { type Camera, fitCamera, fitFocus, sceneBounds } from "./blend";
  import DiagramCanvas from "./DiagramCanvas.svelte";
  import {
    cinematicCoverRect,
    DEFAULT_CINEMATIC,
    type CinematicOptions,
  } from "./cinematic";
  import type { DiagramNode, DiagramScene } from "./scene";
  import type { Box } from "./geometry";
  import { createDiagramTransition } from "./transition.svelte";
  import {
    buildGraduatedGridPatterns,
    GRID_BASE_SPACING,
    GRID_GRADUATIONS,
  } from "./grid";
  import GridPatterns from "./primitives/GridPatterns.svelte";

  let {
    scene,
    viewKey = null,
    linkNodes = false,
    linkLabel,
    onNodeClick,
    onNodeHover,
    onEdgeClick,
    gridVisible = false,
    cinematic = DEFAULT_CINEMATIC,
    overlay,
    focus,
    covered,
    zoom = 1,
  }: {
    /** The scene to present; tweens to it when `viewKey` changes. */
    scene: DiagramScene;
    /**
     * Identity of the view being shown. A change triggers a tween; `null`
     * suppresses presentation until the first real view is known.
     */
    viewKey?: string | null;
    /** Forwarded to DiagramCanvas (read-only DOM contract, labels, hit handling). */
    linkNodes?: boolean;
    linkLabel?: ((node: DiagramNode) => string) | undefined;
    onNodeClick?: ((index: number) => void) | undefined;
    onNodeHover?:
      ((index: number | null, event?: MouseEvent) => void) | undefined;
    /** A click on a drawn connection (the Flow editor's highlight toggle). */
    onEdgeClick?:
      | ((event: MouseEvent, edge: { id: string; label: string }) => void)
      | undefined;
    /** Whether the background grid is drawn. Defaults off so existing
     * read-only hosts (book example) keep their plain backdrop; explore and
     * inventory opt in and wire it to the minimal toolbar. */
    gridVisible?: boolean;
    /** Cinematic tilt (Viewer panel). Defaults off so existing read-only
     * hosts keep their flat picture; explore opts in and wires it to the
     * re-used panel. Applied exactly like the modeling canvas: the tilt
     * lands on the <svg> as CSS vars, the slab offset as node geometry. */
    cinematic?: CinematicOptions;
    /** SVG drawn over the diagram inside the same camera (thread pins),
     * given the scene on screen. */
    overlay?: Snippet<[DiagramScene, ViewOverlay]> | undefined;
    /**
     * What the camera should frame, for a host that points at part of the
     * view (Flow playback): `null` frames the whole scene. Set, it also
     * reframes within one view, but only when the target is not already in
     * sight, so moving between targets that fit keeps the camera still.
     * Omitted (every other host), a view is framed once, on arrival.
     */
    focus?: Box | null | undefined;
    /**
     * Size in screen pixels of a panel floating over the viewport's top-left
     * corner (Flow playback's step card). The camera frames `focus` beside
     * or below it, whichever shows it larger, so the panel never hides what
     * the step points at.
     */
    covered?: { width: number; height: number } | undefined;
    /**
     * With `focus` set: a factor on the camera's framing of it (a Flow
     * step's zoom). A change reframes, gliding there.
     */
    zoom?: number;
  } = $props();

  /** Whether `box` lies wholly inside what the camera shows. */
  function inSight(box: Box): boolean {
    // `box` on screen: inside the viewport and clear of the covering panel.
    const { x, y, zoom } = stage.camera;
    const left = (box.x - x) * zoom;
    const top = (box.y - y) * zoom;
    const right = left + box.width * zoom;
    const bottom = top + box.height * zoom;
    const onScreen =
      left >= 0 &&
      top >= 0 &&
      right <= viewportWidth &&
      bottom <= viewportHeight;
    const underPanel =
      covered !== undefined && left < covered.width && top < covered.height;
    return onScreen && !underPanel;
  }

  /** Whether the camera already shows (about) what `next` would. */
  function sameCamera(next: Camera | null): boolean {
    if (!next) return true;
    const { x, y, zoom } = stage.camera;
    return (
      Math.abs(next.zoom - zoom) < 1e-3 * zoom &&
      Math.abs(next.x - x) * zoom < 1 &&
      Math.abs(next.y - y) * zoom < 1
    );
  }

  const gridPatterns = buildGraduatedGridPatterns(
    GRID_GRADUATIONS,
    GRID_BASE_SPACING,
    "Grid",
  );
  const gridFillId = gridPatterns[gridPatterns.length - 1]?.id ?? "Grid";

  export function zoomToFill(): void {
    if (viewportWidth === 0 || viewportHeight === 0) return;
    const current = stage.shown ? stage.scene : scene;
    const bounds = sceneBounds(current);
    if (!bounds) return;
    const fit = fitCamera(bounds, {
      width: viewportWidth,
      height: viewportHeight,
    });
    untrack(() => {
      // Glide with the same transition the view switches use (it cuts
      // under reduced motion or a zero transition time).
      stage.show(current, fit, {
        transition: true,
        moveCamera: true,
        fromCamera: untrack(() => stage.camera),
      });
    });
  }

  const stage = createDiagramTransition();
  let viewportWidth = $state(0);
  let viewportHeight = $state(0);

  // Under the cinematic tilt the grid must cover the inverse-projected
  // viewport, not just the flat viewBox.
  const gridRect = $derived(
    cinematicCoverRect(
      {
        x: stage.camera.x,
        y: stage.camera.y,
        width: Math.max(viewportWidth, 1) / stage.camera.zoom,
        height: Math.max(viewportHeight, 1) / stage.camera.zoom,
      },
      cinematic,
    ),
  );
  let presentedKey: string | null = null;
  let presentedZoom = 1;

  $effect(() => {
    if (viewKey === null) return;
    if (viewportWidth === 0 || viewportHeight === 0) return;
    // Nothing on the canvas yet (layout still loading, keys not resolved onto
    // the model). Presenting now would claim a camera fit for an empty scene
    // — and mark the key as presented — so the real first present later
    // wouldn't move the camera. Wait for the first meaningful scene instead.
    if (scene.nodes.length === 0 && scene.notes.length === 0) return;
    const whole = sceneBounds(scene);
    const bounds = focus ?? whole;
    // A host that points (`focus` set, even to null) has its target framed
    // where the step card leaves room, with the whole view when that shows
    // it nearly as large, then zoomed by `zoom`.
    const viewport = { width: viewportWidth, height: viewportHeight };
    const factor = zoom;
    const fit = bounds
      ? focus !== undefined
        ? fitFocus(bounds, whole, viewport, covered, factor)
        : fitCamera(bounds, viewport)
      : null;
    // Read here so a scene that changed mid-tween is shown once it settles
    // (the tween itself ends on the scene it started towards).
    const settling = stage.settling;
    // show() writes the stage. Don't let that write resubscribe this effect.
    // A scene update for the view already on screen must not cancel a tween
    // that started because the key changed.
    untrack(() => {
      if (settling && presentedKey === viewKey) return;
      const switching = presentedKey !== null && presentedKey !== viewKey;
      const rezoom = factor !== presentedZoom;
      const reframe =
        focus !== undefined &&
        !switching &&
        presentedKey !== null &&
        bounds !== null &&
        (rezoom || !inSight(bounds)) &&
        !sameCamera(fit);
      stage.show(scene, fit, {
        viewKey,
        // A reframe within one view glides there too, rather than jumping.
        transition: switching || reframe,
        moveCamera: presentedKey === null || switching || reframe,
      });
      presentedKey = viewKey;
      presentedZoom = factor;
    });
  });

  $effect(() => () => stage.destroy());
</script>

<div
  class="relative h-full min-h-0 w-full flex-1"
  bind:clientWidth={viewportWidth}
  bind:clientHeight={viewportHeight}
>
  <svg
    class="diagram-stage"
    width="100%"
    height="100%"
    viewBox="{stage.camera.x} {stage.camera.y} {Math.max(viewportWidth, 1) /
      stage.camera.zoom} {Math.max(viewportHeight, 1) / stage.camera.zoom}"
    class:diagram-cinematic={cinematic.enabled}
    style="--cinematic-ms: {getTransitionMs()}ms; {cinematic.enabled
      ? `--cinematic-rx: ${cinematic.rotateX}deg; --cinematic-rz: ${cinematic.rotateZ}deg; --cinematic-scale: ${cinematic.scale};`
      : ''}"
  >
    <defs>
      <GridPatterns patterns={gridPatterns} />
    </defs>
    {#if gridVisible}
      <rect
        data-testid="diagram-grid"
        fill="url(#{gridFillId})"
        x={gridRect.x}
        y={gridRect.y}
        width={gridRect.width}
        height={gridRect.height}
      />
    {/if}
    <DiagramCanvas
      scene={stage.shown ? stage.scene : scene}
      {linkNodes}
      {linkLabel}
      frozen={stage.settling}
      {onNodeClick}
      {onNodeHover}
      {onEdgeClick}
      extrusionDepth={cinematic.enabled ? cinematic.depth : 0}
      extrusionOpacity={cinematic.slabOpacity}
      extrusionSpinDeg={cinematic.enabled ? cinematic.rotateZ : 0}
    />
    {@render overlay?.(stage.shown ? stage.scene : scene, stage.overlay)}
  </svg>
</div>
