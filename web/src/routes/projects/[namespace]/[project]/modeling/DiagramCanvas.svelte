<svelte:options namespace="svg" />

<script lang="ts">
  // The one SVG fragment every Rhizome diagram is drawn with. It is not an
  // <svg>: the host owns the camera (viewBox, pan, zoom) and the pointer
  // handlers on that element. This component paints the nodes, edges, notes
  // and overlays of a scene where its drawing puts them, and reports which
  // thing was hit.
  import { draft_path, type SceneTone } from "rhizome";
  import AnnotationText from "./AnnotationText.svelte";
  import DiagramConnectionBody from "./DiagramConnectionBody.svelte";
  import DiagramNodeBody from "./DiagramNodeBody.svelte";
  import DiagramTag from "./DiagramTag.svelte";
  import {
    type DrawnEdge,
    type DrawnNode,
    drawingOf,
    noteBounds,
    noteDrawing,
    portOpacity,
  } from "./drawing";
  import { selectionMark } from "./selectionTransition";
  import Outline from "./primitives/Outline.svelte";
  import Pin from "./primitives/Pin.svelte";
  import Route from "./primitives/Route.svelte";
  import {
    BOLD,
    cornerSquare,
    EMPHASIS,
    HAIRLINE,
    SPOTLIGHT,
  } from "./primitives/stroke";
  import {
    computeDirectionalHandles,
    computeResizeHandles,
    type ResizeHandle,
  } from "./geometry";
  import Icon from "../../../../../components/Icon.svelte";
  import {
    builtin,
    ICON_STROKE_EMPHASIS,
    resolveModelIcon,
  } from "../../../../../iconHelper";
  import type { DiagramEdge, DiagramNode, DiagramScene } from "./scene";
  import { colorToSvgStroke, TONE_COLORS } from "./visuals";

  // Same hit-area sizes the modeling page used before this canvas existed.
  const CORNER_HANDLE_SIZE = 10;
  const EDGE_HANDLE_THICKNESS = 6;
  const BADGE_PADDING = 4;

  let {
    scene,
    markerId = "arrow",
    linkNodes = false,
    linkLabel,
    busy = false,
    onNodePointerDown,
    onNodeClick,
    onNodeDblClick,
    onNodeContextMenu,
    onNodeHover,
    onDiagnosticHover,
    badgesVisible = true,
    onPortPointerDown,
    onPortDragStart,
    onResizePointerDown,
    onEdgeClick,
    onEdgePointerDown,
    onEdgeContextMenu,
    edgeLabel,
    onNotePointerDown,
    onNoteDblClick,
    onNoteContextMenu,
    onNoteResizePointerDown,
    frozen = false,
    /** Indexes of nodes a move/resize gesture is transforming: their bodies
     * render half-transparent (200ms fade both ways). Read-only hosts leave
     * it empty. */
    translucentNodeIds = new Set<number>(),
    extrusionDepth = 0,
    extrusionOpacity = 1,
    extrusionSpinDeg = 0,
  }: {
    scene: DiagramScene;
    badgesVisible?: boolean;
    /** Id of the arrow marker, so two canvases on one page do not share it. */
    markerId?: string | undefined;
    /** Wrap each node in `<a>`, preserving the read-only DOM contract (`a > g > g`). */
    linkNodes?: boolean | undefined;
    /**
     * How a linked node announces itself, for surfaces whose click means
     * something other than "open its detailed view" — the default wording would
     * then be a small lie to anyone listening. Omit to use {@link detailLabel}.
     */
    linkLabel?: ((node: DiagramNode) => string) | undefined;
    /** Auto-layout is writing positions; node and resize cursors become `wait`. */
    busy?: boolean | undefined;
    onNodePointerDown?:
      ((event: PointerEvent, index: number) => void) | undefined;
    onNodeClick?: ((index: number) => void) | undefined;
    onNodeDblClick?: ((event: MouseEvent, index: number) => void) | undefined;
    onNodeContextMenu?:
      ((event: MouseEvent, index: number) => void) | undefined;
    onDiagnosticHover?:
      | ((item: DiagramNode | DrawnEdge | null, event: MouseEvent) => void)
      | undefined;
    onNodeHover?:
      ((index: number | null, event?: MouseEvent) => void) | undefined;
    onPortPointerDown?:
      | ((
          event: PointerEvent,
          index: number,
          portLabel: string | null,
          worldPoint: { x: number; y: number },
        ) => void)
      | undefined;
    /** Perimeter-slider drag of a port dot (plain left-drag). Alt/Shift+drag
     * on a port still starts a connection via `onPortPointerDown`. */
    onPortDragStart?:
      | ((event: PointerEvent, index: number, portLabel: string) => void)
      | undefined;
    onResizePointerDown?:
      | ((event: PointerEvent, index: number, handle: ResizeHandle) => void)
      | undefined;
    onEdgeClick?:
      | ((
          event: MouseEvent,
          edge: { id: string; label: string; from: number; to: number },
        ) => void)
      | undefined;
    onEdgeContextMenu?:
      ((event: MouseEvent, label: string) => void) | undefined;
    /** Drag of a connection's line, which moves the ports at its ends. */
    onEdgePointerDown?:
      ((event: PointerEvent, edge: DiagramEdge) => void) | undefined;
    /**
     * How an edge announces itself, for surfaces where selecting one is what
     * there is to do. It makes every edge a button for the keyboard and for
     * assistive technology too, pressed while the edge is selected.
     */
    edgeLabel?: ((edge: DiagramEdge) => string) | undefined;
    onNotePointerDown?:
      ((event: PointerEvent, index: number) => void) | undefined;
    onNoteDblClick?: ((event: MouseEvent, index: number) => void) | undefined;
    onNoteContextMenu?:
      ((event: MouseEvent, index: number) => void) | undefined;
    onNoteResizePointerDown?:
      | ((event: PointerEvent, index: number, handle: ResizeHandle) => void)
      | undefined;
    /** Ignore hits while a transition is moving nodes out from under the cursor. */
    frozen?: boolean | undefined;
    /** Indexes of nodes a move/resize gesture is transforming (half-transparent bodies). */
    translucentNodeIds?: ReadonlySet<number> | undefined;
    /** Solid slab behind every node body (fake extrusion, see
     * DiagramNodeBody). 0 disables it. */
    extrusionDepth?: number | undefined;
    /** Slab translucency. */
    extrusionOpacity?: number | undefined;
    /** Z spin (deg) the slab offset counter-rotates by. */
    extrusionSpinDeg?: number | undefined;
  } = $props();

  function fade(opacity: number | undefined): number | undefined {
    return opacity !== undefined && opacity < 1 ? opacity : undefined;
  }

  // All pulses start together: when a connection joins, as one added to a
  // `realized_by` list does, the others start over with it. The pulse is the
  // first of an edge's animations, and the fade-in is not replayed.
  function startPulses(): void {
    for (const edge of document.querySelectorAll(".diagram-edge--realizing")) {
      const [pulse] = edge.getAnimations();
      if (pulse) pulse.startTime = document.timeline.currentTime;
    }
  }

  // Dots are an editing affordance: they render only where a gesture can
  // start one (the modeling page passes handlers; read-only scenes pass
  // neither and get labels only). Labels always render.
  let portsInteractive = $derived(
    onPortDragStart !== undefined || onPortPointerDown !== undefined,
  );
  // Hovered port dot (`<node index>:<port label>`), for the hover pop.
  // Modeling-only affordance: read-only scenes render no ports, so this
  // stays null there and costs nothing.
  let hoveredPortKey: string | null = $state(null);
  let edgeInteractive = $derived(
    onEdgeClick !== undefined || onEdgeContextMenu !== undefined,
  );
  let notesInteractive = $derived(
    onNotePointerDown !== undefined ||
      onNoteDblClick !== undefined ||
      onNoteContextMenu !== undefined ||
      onNoteResizePointerDown !== undefined,
  );

  // Where everything goes. A transition hands over a new scene every frame, so
  // this is worked out once per scene, never per node or per edge.
  let drawing = $derived(drawingOf(scene));

  function toneColor(tone: SceneTone | undefined): string {
    return tone ? TONE_COLORS[tone] : "var(--line-strong)";
  }
  function edgeColor(edge: DiagramEdge): string {
    return edge.selected
      ? "var(--accent)"
      : edge.realizing
        ? "currentColor"
        : toneColor(edge.tone);
  }

  // The ends of edges on pins. Two edges in a row share the pin between
  // them, so what stands out is drawn over what does not, the selected edge
  // over everything.
  let pinnedEdges = $derived.by(() => {
    const rank = ({ selected, tone }: DiagramEdge) =>
      selected ? 3 : tone === "accent" ? 2 : tone ? 1 : 0;
    return scene.edges
      .filter((edge) => edge.pins)
      .sort((a, b) => rank(a) - rank(b));
  });

  function pressEdge(event: KeyboardEvent): void {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    event.currentTarget?.dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
  }

  function worldPoint(
    node: DiagramNode,
    local: { x: number; y: number },
  ): { x: number; y: number } {
    return { x: node.box.x + local.x, y: node.box.y + local.y };
  }

  function showsConnectHandles({ handles }: DiagramNode): boolean {
    return handles === "connect" || handles === "both";
  }

  function detailLabel(node: DiagramNode): string {
    return `${node.label}${
      node.dimmed ? ", no detailed view" : ", open detailed view"
    }`;
  }
</script>

<defs>
  <marker
    id={markerId}
    markerWidth="8"
    markerHeight="6"
    refX="8"
    refY="3"
    orient="auto"
  >
    <polygon points="0 0, 8 3, 0 6" fill="var(--line-strong)" />
  </marker>
</defs>

{#snippet nodeGraphic({ node, label, badge }: DrawnNode)}
  {const findings = $derived(scene.findings?.nodes.get(node.index))}
  {const showResize = $derived(
    node.handles === "resize" || node.handles === "both",
  )}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <g
    data-testid="diagram-node"
    data-node-id={node.id}
    transform="translate({node.box.x}, {node.box.y})"
    class={[
      onNodeClick !== undefined && "cursor-pointer",
      node.dimmed && "opacity-90",
    ]}
    opacity={fade(node.opacity)}
    style:pointer-events={frozen || fade(node.opacity) !== undefined
      ? "none"
      : undefined}
    style:cursor={onNodePointerDown !== undefined
      ? busy
        ? "wait"
        : "grab"
      : undefined}
    onpointerdown={onNodePointerDown
      ? (event) => onNodePointerDown?.(event, node.index)
      : undefined}
    ondblclick={onNodeDblClick
      ? (event) => onNodeDblClick?.(event, node.index)
      : undefined}
    oncontextmenu={onNodeContextMenu
      ? (event) => onNodeContextMenu?.(event, node.index)
      : undefined}
    onmouseenter={onNodeHover || findings
      ? (event) => {
          onNodeHover?.(node.index, event);
          if (findings) onDiagnosticHover?.(node, event);
        }
      : undefined}
    onmousemove={onNodeHover
      ? (event) => onNodeHover?.(node.index, event)
      : undefined}
    onmouseleave={onNodeHover || findings
      ? (event) => {
          onNodeHover?.(null, event);
          if (findings) onDiagnosticHover?.(null, event);
        }
      : undefined}
  >
    {#if node.title && !findings}<title>{node.title}</title>{/if}
    <DiagramNodeBody
      label={node.label}
      layout={label}
      width={node.box.width}
      height={node.box.height}
      slabDepth={extrusionDepth}
      slabOpacity={extrusionOpacity}
      slabSpinDeg={extrusionSpinDeg}
      icon={resolveModelIcon(node.icon)?.icon ?? null}
      color={node.color}
      border={node.border}
      font={node.font}
      selected={node.selected}
      translucent={translucentNodeIds.has(node.index)}
    />
    {#if badgesVisible && badge}
      <g
        data-testid="diagram-diagnostic-indicator"
        pointer-events="none"
        aria-hidden="true"
        opacity={fade(node.badgeOpacity)}
      >
        <Outline
          box={{
            x: badge.x,
            y: badge.y,
            width: badge.size,
            height: badge.size,
          }}
          offset={BADGE_PADDING}
          rx={badge.size / 2 + BADGE_PADDING}
          fill="light-dark(color-mix(in oklab, var(--warning-solid) 70%, var(--warning-tint)), var(--warning-solid))"
          stroke="none"
        />
        <Icon
          icon={builtin("triangle-exclamation-point")}
          x={badge.x}
          y={badge.y}
          width={badge.size}
          height={badge.size}
          strokeWidth={ICON_STROKE_EMPHASIS}
          style="color: var(--on-status)"
        />
      </g>
    {/if}
    {#if node.spotlight}
      <!-- A Flow step's highlight: a bold accent frame clear of the part,
           tinted inside so the whole part lights up. Pages animate it
           through the `diagram-spotlight` test id's class. -->
      <g
        data-testid="diagram-spotlight"
        class="diagram-spotlight"
        style="pointer-events: none"
      >
        <Outline
          box={{ x: 0, y: 0, width: node.box.width, height: node.box.height }}
          offset={7}
          stroke="var(--accent)"
          strokeWidth={SPOTLIGHT}
          fill="var(--accent)"
          fillOpacity={0.12}
        />
      </g>
    {/if}
    {#if node.reparentTarget}
      <Outline
        testid="diagram-reparent-target"
        box={{ x: 0, y: 0, width: node.box.width, height: node.box.height }}
        offset={4}
        stroke="var(--accent)"
        strokeWidth={BOLD}
        dasharray="4 4"
        class="animate-pulse motion-reduce:animate-none"
        style="pointer-events: none"
      />
    {/if}
    {#if showResize}
      {#each computeResizeHandles(node.box.width, node.box.height, CORNER_HANDLE_SIZE, EDGE_HANDLE_THICKNESS) as handle (handle.handle)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <rect
          data-testid="diagram-resize-handle"
          x={handle.x}
          y={handle.y}
          width={handle.width}
          height={handle.height}
          fill="transparent"
          style="cursor: {busy ? 'wait' : handle.cursor}"
          onpointerdown={onResizePointerDown
            ? (event) => onResizePointerDown?.(event, node.index, handle.handle)
            : undefined}
        />
      {/each}
    {/if}
    {#if showsConnectHandles(node)}
      <!-- The handles scale and fade with the selection frames. One group
           inside the {#if}, so the local transition plays when the
           selection toggles (it would not on the {#each} items). -->
      <g
        data-testid="diagram-connect-handles"
        transition:selectionMark
        style="transform-box: fill-box; transform-origin: center"
      >
        {#each computeDirectionalHandles(node.box.width, node.box.height) as handle (handle.side)}
          <g
            data-testid="diagram-side-handle"
            transform="translate({handle.x}, {handle.y})"
          >
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <circle
              r="8"
              fill="transparent"
              class="cursor-crosshair"
              onpointerdown={onPortPointerDown
                ? (event) =>
                    onPortPointerDown?.(
                      event,
                      node.index,
                      null,
                      worldPoint(node, handle),
                    )
                : undefined}
            >
              <title>Drag connection from {handle.side}</title>
            </circle>
            <Pin
              fill="var(--accent)"
              stroke="var(--bg)"
              style="pointer-events: none"
            />
          </g>
        {/each}
      </g>
    {/if}
  </g>
{/snippet}

{#each drawing.nodes as drawn (drawn.node.id)}
  {const { node } = $derived(drawn)}
  {#if linkNodes}
    <!--
      The <g> is what makes the <a> an SVG anchor. Without an SVG ancestor
      in this file, Svelte compiles <a> (and then the root <defs>) as HTML,
      and the link has no box.
    -->
    <g>
      <a
        href={onNodeClick ? "#" : undefined}
        style:pointer-events={frozen ? "none" : undefined}
        aria-label={onNodeClick
          ? linkLabel
            ? linkLabel(node)
            : detailLabel(node)
          : undefined}
        onclick={onNodeClick
          ? (event) => {
              event.preventDefault();
              onNodeClick?.(node.index);
            }
          : undefined}
      >
        {@render nodeGraphic(drawn)}
      </a>
    </g>
  {:else}
    {@render nodeGraphic(drawn)}
  {/if}
{/each}

{#each drawing.lines as { line, path, tip } (line.id)}
  {const guide = $derived(line.kind === "guide")}
  <Route
    testid="diagram-{line.kind}"
    {path}
    {tip}
    stroke={toneColor(line.tone)}
    strokeWidth={guide || line.tone === "accent" ? EMPHASIS : HAIRLINE}
    dasharray={guide ? "2 4" : "4 4"}
    opacity={fade(line.opacity)}
    style="pointer-events: none"
  />
{/each}

{#snippet edgeGraphic(drawn: DrawnEdge)}
  <DiagramConnectionBody
    {drawn}
    color={edgeColor(drawn.edge)}
    interactive={edgeInteractive}
    onLabelHover={scene.findings?.edges.has(drawn.edge.connection)
      ? onDiagnosticHover
      : undefined}
    focusFrame={edgeLabel !== undefined}
  />
{/snippet}

<!--
  Connections are drawn after nodes so arrows and labels are never hidden
  behind an opaque node fill. A route may still cross an unrelated node;
  dodging nodes is a separate routing change.
-->
{#each drawing.edges as drawn (drawn.edge.id)}
  {const { edge } = $derived(drawn)}
  {const findings = $derived(scene.findings?.edges.get(edge.connection))}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <g
    data-testid="diagram-edge"
    opacity={fade(edge.opacity)}
    stroke-width={edge.selected || edge.realizing ? EMPHASIS : HAIRLINE}
    style:pointer-events={frozen || fade(edge.opacity) !== undefined
      ? "none"
      : undefined}
    class={[
      onEdgePointerDown && edge.fromPort && edge.toPort
        ? "cursor-move"
        : edgeInteractive && "cursor-pointer",
      edge.selected && "diagram-edge--highlighted",
      edge.realizing && "diagram-edge--realizing",
    ]}
    onclick={onEdgeClick ? (event) => onEdgeClick?.(event, edge) : undefined}
    onpointerdown={onEdgePointerDown
      ? (event) => onEdgePointerDown?.(event, edge)
      : undefined}
    oncontextmenu={onEdgeContextMenu
      ? (event) => onEdgeContextMenu?.(event, edge.label)
      : undefined}
    {@attach edge.realizing && startPulses}
  >
    {#if edge.title && !findings}<title>{edge.title}</title>{/if}
    {#if edgeLabel}
      <g
        class="diagram-edge-button"
        role="button"
        tabindex="0"
        aria-label={edgeLabel(edge)}
        aria-pressed={edge.selected}
        onkeydown={pressEdge}
      >
        {@render edgeGraphic(drawn)}
      </g>
    {:else}
      {@render edgeGraphic(drawn)}
    {/if}
  </g>
{/each}

{#each pinnedEdges as edge (edge.id)}
  <g opacity={fade(edge.opacity)} style="pointer-events: none">
    {#each edge.pins ? [edge.pins.a, edge.pins.b] : [] as pin, i (i)}
      <Pin
        cx={pin.x}
        cy={pin.y}
        fill="var(--bg)"
        stroke={edgeColor(edge)}
        strokeWidth={edge.selected ? EMPHASIS : HAIRLINE}
      />
    {/each}
  </g>
{/each}

<!--
  Ports above connections: edges are drawn after node bodies so crossing
  lines stay visible over unrelated fills — but a line ending at a port
  would then bury the dot (worse when selected: thicker + primary). This
  layer draws ports on top of every edge.

  The drawing has the ports that show: those that a drawn edge names and
  those that the view marks as shown (`port.visible`). While someone draws a
  connection, that is every port. The dot (hit area + dot) is an editing
  affordance: it comes with the connect handles of its component, and when the
  component or a connection that names the port is selected.

  Fading: a port that only its connections show fades in with the arriving one
  and out with the leaving one, instead of blinking at a transition boundary
  (see `portOpacity`).
-->
{#each drawing.nodes as { node, ports } (node.id)}
  {#each ports as drawn (drawn.port.label)}
    {const { port, at, tag, edges } = $derived(drawn)}
    {const portKey = $derived(`${String(node.index)}:${port.label}`)}
    {const hovered = $derived(hoveredPortKey === portKey)}
    {const dotVisible = $derived(
      portsInteractive &&
        (node.selected ||
          showsConnectHandles(node) ||
          edges.some((edge) => edge.selected)),
    )}
    {const opacity = $derived(fade(portOpacity(node, drawn)))}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <g
      data-testid="diagram-port"
      data-node-id={node.id}
      {opacity}
      style:pointer-events={frozen || opacity !== undefined
        ? "none"
        : undefined}
    >
      <!-- Outlined like the component it belongs to. -->
      <DiagramTag
        label={port.label}
        {tag}
        stroke={colorToSvgStroke(node.color) ?? "var(--line-strong)"}
      />
      {#if dotVisible}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <circle
          cx={at.x}
          cy={at.y}
          r="8"
          fill="transparent"
          class={onPortDragStart ? "cursor-move" : "cursor-crosshair"}
          onmouseenter={() => (hoveredPortKey = portKey)}
          onmouseleave={() => {
            if (hoveredPortKey === portKey) hoveredPortKey = null;
          }}
          onpointerdown={(event) => {
            // Plain left-drag moves the port along the outline;
            // Alt/Shift+drag starts a connection from the existing port.
            if (event.button !== 0) return;
            if (event.altKey || event.shiftKey) {
              onPortPointerDown?.(event, node.index, port.label, at);
            } else if (onPortDragStart) {
              onPortDragStart(event, node.index, port.label);
            } else {
              onPortPointerDown?.(event, node.index, port.label, at);
            }
          }}
        >
          <title>
            {`${port.label} (${port.role}, ${port.protocol || "untyped"}) — drag to move${port.label.includes("/") ? "" : ", Alt+drag to connect"}`}
          </title>
        </circle>
        <!-- CanvasNode: a 7px square pin on the outline, bg-filled with a
             line-strong stroke; hover marks it in accent. The role is in
             the tooltip, not a color. -->
        <Pin
          testid="diagram-port-pin"
          cx={at.x}
          cy={at.y}
          fill={hovered ? "var(--accent)" : "var(--bg)"}
          stroke={hovered ? "var(--accent)" : "var(--line-strong)"}
          style="pointer-events: none; transition: fill 100ms ease-out, stroke 100ms ease-out"
        />
      {/if}
    </g>
  {/each}
{/each}

{#each scene.notes as note (note.id)}
  {const hit = $derived(noteBounds(note))}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <g
    opacity={fade(note.opacity)}
    style:pointer-events={frozen || fade(note.opacity) !== undefined
      ? "none"
      : undefined}
    class={[notesInteractive && "cursor-grab"]}
    onpointerdown={onNotePointerDown
      ? (event) => onNotePointerDown?.(event, note.index)
      : undefined}
    oncontextmenu={onNoteContextMenu
      ? (event) => onNoteContextMenu?.(event, note.index)
      : undefined}
    ondblclick={onNoteDblClick
      ? (event) => onNoteDblClick?.(event, note.index)
      : undefined}
  >
    {#if notesInteractive}
      <rect
        x={hit.x}
        y={hit.y}
        width={hit.width}
        height={hit.height}
        fill="transparent"
        style="cursor: grab"
      />
    {/if}
    {#if note.selected}
      {const grip = $derived(
        cornerSquare(hit, "top-right", CORNER_HANDLE_SIZE),
      )}
      <Outline
        testid="diagram-note-frame"
        box={hit}
        stroke="var(--accent)"
        style="pointer-events: none"
      />
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <rect
        data-testid="diagram-note-resize"
        x={grip.x}
        y={grip.y}
        width={grip.width}
        height={grip.height}
        fill="var(--accent)"
        fill-opacity="0.9"
        style="cursor: nesw-resize"
        onpointerdown={onNoteResizePointerDown
          ? (event) => onNoteResizePointerDown?.(event, note.index, "top-right")
          : undefined}
      />
    {/if}
    <g transform="translate({note.x} {note.y}) scale({note.scale})">
      <AnnotationText
        drawing={noteDrawing(note.text)}
        ink={note.selected ? "var(--accent)" : "var(--ink)"}
        linksNeedModifier={notesInteractive}
      />
    </g>
  </g>
{/each}

{#each scene.overlays as overlay (`${overlay.type}-${overlay.type === "marquee" ? overlay.box.x : overlay.from.x}`)}
  {#if overlay.type === "marquee"}
    <Outline
      testid="diagram-marquee"
      box={overlay.box}
      fill="var(--accent)"
      fillOpacity={0.15}
      stroke="var(--accent)"
      style="pointer-events: none"
    />
  {:else}
    <path
      data-testid="diagram-rubber-band"
      d={draft_path(overlay.from.x, overlay.from.y, overlay.to.x, overlay.to.y)}
      fill="none"
      stroke="var(--accent)"
      stroke-width={BOLD}
      stroke-dasharray="4 4"
      marker-end="url(#{markerId})"
      class="animate-pulse motion-reduce:animate-none"
      style="pointer-events: none"
    />
  {/if}
{/each}

<style>
  /* Only the keyboard needs to know where it is. */
  .diagram-edge-button:focus {
    outline: none;
  }
  .diagram-edge-button:not(:focus-visible) :global(.diagram-focus-frame) {
    display: none;
  }

  /* While a connection is selected, the ones that realize it pulse in yellow.
     They are drawn as heavy as the selected one. Yellow is
     faint on a light canvas, so the pulse goes halfway to the usual grey
     instead of fading out. It takes a second to fade in from the look of any
     other connection, which shows that it follows from the selection. */
  .diagram-edge--realizing {
    color: var(--color-warning);
    animation:
      realization-pulse 2s ease-in-out 1s infinite,
      realization-in 1s ease-in-out;
  }

  @keyframes realization-in {
    from {
      color: var(--line-strong);
      stroke-width: 1px;
    }
  }

  @keyframes realization-pulse {
    50% {
      color: color-mix(in oklab, var(--color-warning), var(--line-strong));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .diagram-edge--realizing {
      animation: none;
    }
  }
</style>
