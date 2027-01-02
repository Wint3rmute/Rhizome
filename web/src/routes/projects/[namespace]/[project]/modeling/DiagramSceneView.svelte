<script lang="ts">
  import type { ViewOverlay } from "./transition.svelte";
  // Presents a DiagramScene with the shared camera/scene tween. Hosts hand
  // over the scene they want on screen plus a stable `viewKey` for the view
  // being shown; when the key changes, the stage tweens from the currently
  // displayed scene to the new one (the Settings transition time, honoring prefers-reduced-motion).
  // The same key re-supplied (e.g. an async layout resolving for the view
  // already on screen) is a cut, never a re-tween.
  //
  // This is the single home of the present loop of every read-only diagram:
  // DiagramViewer, the book-example embed and a connection's breakdown. Hosts
  // keep chrome, empty/crash states, and hover/navigation callbacks.
  import { untrack, type Snippet } from "svelte";
  import DocHoverCard from "../../../../../components/DocHoverCard.svelte";
  import { screenZoom } from "../../../../../components/hoverRest";
  import type { HoverDoc } from "./componentDocs.svelte";
  import {
    type Fingers,
    pinchCamera,
    touchGestures,
  } from "../../../../../touchGestures";
  import { clampZoom } from "../../../../../zoom";
  import { getTransitionMs } from "../../../../../TransitionState.svelte";
  import {
    type Camera,
    type Covered,
    fitCamera,
    fitFocus,
    sceneBounds,
  } from "./blend";
  import DiagramCanvas from "./DiagramCanvas.svelte";
  import DiagnosticHover from "./DiagnosticHover.svelte";
  import {
    cinematicCoverRect,
    DEFAULT_CINEMATIC,
    type CinematicOptions,
  } from "./cinematic";
  import type { DiagramEdge, DiagramNode, DiagramScene } from "./scene";
  import type { Box } from "./geometry";
  import { createDiagramTransition } from "./transition.svelte";
  import Grid from "./primitives/Grid.svelte";

  let {
    scene,
    viewKey = null,
    linkNodes = false,
    linkLabel,
    onNodeClick,
    onNodeHover,
    onEdgeClick,
    edgeLabel,
    gridVisible = false,
    badgesVisible = false,
    cinematic = DEFAULT_CINEMATIC,
    overlay,
    camera,
    focus,
    covered,
    zoom = 1,
    moving = $bindable(false),
    pannable = false,
    shownZoom = $bindable(1),
    docOf,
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
    edgeLabel?: ((edge: DiagramEdge) => string) | undefined;
    /** Whether the background grid is drawn. Defaults off so existing
     * read-only hosts (book example) keep their plain backdrop; explore and
     * inventory opt in and wire it to the minimal toolbar. */
    gridVisible?: boolean;
    /** Whether diagnostic warning badges are drawn on component corners.
     * Defaults off so existing read-only hosts keep their clean picture. */
    badgesVisible?: boolean;
    /** Cinematic tilt (Viewer panel). Defaults off so existing read-only
     * hosts keep their flat picture; explore opts in and wires it to the
     * re-used panel. Applied exactly like the modeling canvas: the tilt
     * lands on the <svg> as CSS vars, the slab offset as node geometry. */
    cinematic?: CinematicOptions;
    /** SVG drawn over the diagram inside the same camera (thread pins),
     * given the scene on screen. */
    overlay?: Snippet<[DiagramScene, ViewOverlay]> | undefined;
    /**
     * The camera to take, from a host that lays its scene out for the space
     * it has and scrolls the rest (a connection's breakdown). A change of view
     * glides there, and any other change is followed at once. Without it the
     * view is framed here.
     */
    camera?: Camera | undefined;
    /**
     * What the camera should frame, for a host that points at part of the
     * view (Flow playback): `null` frames the whole scene. Set, it also
     * reframes within one view whenever the framing it asks for changes, so
     * a step always lands on the same camera whichever way it was reached.
     * Omitted (every other host), a view is framed once, on arrival.
     */
    focus?: Box | null | undefined;
    /**
     * Size in screen pixels of a panel floating over the viewport's top-left
     * corner (Flow playback's step card). The camera frames `focus` beside
     * or below it, whichever shows it larger, so the panel never hides what
     * the step points at.
     */
    covered?: Covered | undefined;
    /**
     * With `focus` set: a factor on the camera's framing of it (a Flow
     * step's zoom). A change reframes, gliding there.
     */
    zoom?: number;
    /** True while the camera or scene is tweening (bind to wait for it). */
    moving?: boolean;
    /** Whether a drag pans, and the wheel or two fingers zoom (an embed). */
    pannable?: boolean;
    /** The zoom on screen, where 1 draws a unit as a pixel (bind to show it). */
    shownZoom?: number;
    /** The documentation of a component, shown by the cursor over its box. */
    docOf?: ((index: number) => HoverDoc | null) | undefined;
  } = $props();

  let diagnosticHover = $state<ReturnType<typeof DiagnosticHover>>();
  let hovered = $state<{
    index: number;
    client: { x: number; y: number };
    zoom: number;
  } | null>(null);
  let viewportEl = $state<HTMLDivElement | undefined>();
  // Read again when the page scrolls under a cursor that stays.
  let scrolled = $state(0);
  $effect(() => {
    if (!docOf) return;
    const onScroll = () => (scrolled += 1);
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  });
  const hoverAt = $derived.by(() => {
    void scrolled;
    if (!hovered || !viewportEl) return null;
    const rect = viewportEl.getBoundingClientRect();
    return { x: hovered.client.x - rect.left, y: hovered.client.y - rect.top };
  });

  function nodeHover(index: number | null, event?: MouseEvent): void {
    onNodeHover?.(index, event);
    hovered =
      index === null || !event || scene.findings?.nodes.has(index)
        ? null
        : {
            index,
            client: { x: event.clientX, y: event.clientY },
            zoom: screenZoom(event),
          };
  }

  /** Whether two camera targets frame (about) the same thing. */
  function sameFit(a: Camera | null, b: Camera | null): boolean {
    if (!a || !b) return a === b;
    return (
      Math.abs(a.zoom - b.zoom) < 1e-3 * b.zoom &&
      Math.abs(a.x - b.x) * b.zoom < 1 &&
      Math.abs(a.y - b.y) * b.zoom < 1
    );
  }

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

  /** Back to a zoom of 1, with the top-left corner at the origin. */
  export function resetZoom(): void {
    stage.place({ x: 0, y: 0, zoom: 1 });
  }

  let panFrom = $state<{ x: number; y: number } | null>(null);

  function onPointerDown(event: PointerEvent): void {
    if (!pannable || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    panFrom = { x: event.clientX, y: event.clientY };
  }

  function onPointerMove(event: PointerEvent): void {
    if (!panFrom) return;
    const { x, y, zoom } = stage.camera;
    stage.place({
      x: x - (event.clientX - panFrom.x) / zoom,
      y: y - (event.clientY - panFrom.y) / zoom,
      zoom,
    });
    panFrom = { x: event.clientX, y: event.clientY };
  }

  function stopPanning(): void {
    panFrom = null;
  }

  // Zooms about the pointer, so the point under it stays.
  function onWheel(event: WheelEvent): void {
    if (!pannable) return;
    event.preventDefault();
    const { x, y, zoom } = stage.camera;
    const next = clampZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
    if (next === zoom) return;
    const rect = (event.currentTarget as Element).getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    stage.place({
      x: x + px / zoom - px / next,
      y: y + py / zoom - py / next,
      zoom: next,
    });
  }

  function onPinch(from: Fingers, to: Fingers): void {
    stage.place(pinchCamera(stage.camera, from, to));
  }

  /** Tell a view that glides that its host has scrolled by so many pixels
   * in the meantime, so that the picture does not jump. */
  export function hold(dx: number, dy: number): void {
    stage.hold(dx, dy);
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
  // The camera the last present aimed at, from this effect's own inputs (not
  // where the camera is now), so framing never depends on the path taken.
  let presentedFit: Camera | null = null;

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
    const fit =
      camera ??
      (bounds
        ? focus !== undefined
          ? fitFocus(bounds, whole, viewport, covered, factor)
          : fitCamera(bounds, viewport)
        : null);
    // Read here so a scene that changed mid-tween is shown once it settles
    // (the tween itself ends on the scene it started towards).
    const settling = stage.settling;
    // show() writes the stage. Don't let that write resubscribe this effect.
    // A scene update for the view already on screen must not cancel a tween
    // that started because the key changed.
    untrack(() => {
      if (settling && presentedKey === viewKey) {
        // The page around the diagram changes with the view, and so does the
        // space a host has for it. That is known only once the glide began.
        if (camera) stage.retarget(scene, camera);
        return;
      }
      const switching = presentedKey !== null && presentedKey !== viewKey;
      const reframe =
        focus !== undefined &&
        !switching &&
        presentedKey !== null &&
        fit !== null &&
        !sameFit(fit, presentedFit);
      stage.show(scene, fit, {
        viewKey,
        // A reframe within one view glides there too, rather than jumping.
        transition: switching || reframe,
        moveCamera:
          camera !== undefined || presentedKey === null || switching || reframe,
      });
      presentedKey = viewKey;
      presentedFit = fit;
    });
  });

  $effect(() => {
    moving = stage.settling;
  });

  $effect(() => {
    shownZoom = stage.camera.zoom;
  });

  $effect(() => () => stage.destroy());
</script>

<div
  bind:this={viewportEl}
  class="relative h-full min-h-0 w-full flex-1"
  bind:clientWidth={viewportWidth}
  bind:clientHeight={viewportHeight}
>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <svg
    class={[
      "diagram-stage diagram-text",
      cinematic.enabled && "diagram-cinematic",
      pannable && "diagram-surface select-none",
    ]}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={stopPanning}
    onpointerleave={stopPanning}
    onwheel={onWheel}
    {@attach pannable
      ? touchGestures({ onPinch, onInterrupt: stopPanning })
      : undefined}
    width="100%"
    height="100%"
    viewBox="{stage.camera.x} {stage.camera.y} {Math.max(viewportWidth, 1) /
      stage.camera.zoom} {Math.max(viewportHeight, 1) / stage.camera.zoom}"
    style:cursor={pannable ? (panFrom ? "grabbing" : "grab") : undefined}
    style="--cinematic-ms: {getTransitionMs()}ms; {cinematic.enabled
      ? `--cinematic-rx: ${cinematic.rotateX}deg; --cinematic-rz: ${cinematic.rotateZ}deg; --cinematic-scale: ${cinematic.scale};`
      : ''}"
  >
    {#if gridVisible}
      <Grid testid="diagram-grid" box={gridRect} />
    {/if}
    <DiagramCanvas
      scene={stage.shown ? stage.scene : scene}
      {badgesVisible}
      {linkNodes}
      {linkLabel}
      frozen={stage.settling}
      {onNodeClick}
      onNodeHover={onNodeHover || docOf ? nodeHover : undefined}
      onDiagnosticHover={scene.findings
        ? (item, event) => diagnosticHover?.hover(item, event)
        : undefined}
      {onEdgeClick}
      {edgeLabel}
      extrusionDepth={cinematic.enabled ? cinematic.depth : 0}
      extrusionOpacity={cinematic.slabOpacity}
      extrusionSpinDeg={cinematic.enabled ? cinematic.rotateZ : 0}
    />
    {@render overlay?.(stage.shown ? stage.scene : scene, stage.overlay)}
  </svg>
  {#if scene.findings}
    <DiagnosticHover
      bind:this={diagnosticHover}
      scene={stage.shown ? stage.scene : scene}
      disabled={stage.settling}
      width={viewportWidth}
      height={viewportHeight}
    />
  {/if}
  {#if docOf}
    <DocHoverCard
      doc={hovered ? docOf(hovered.index) : null}
      at={hoverAt}
      container={{ w: viewportWidth, h: viewportHeight }}
      zoom={hovered?.zoom ?? 1}
    />
  {/if}
</div>
