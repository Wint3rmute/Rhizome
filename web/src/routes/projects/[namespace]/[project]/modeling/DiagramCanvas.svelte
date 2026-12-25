<svelte:options namespace="svg" />

<script lang="ts">
  // The one SVG fragment every Rhizome diagram is drawn with. It is not an
  // <svg>: the host owns the camera (viewBox, pan, zoom) and the pointer
  // handlers on that element. This component turns a scene into nodes, edges,
  // notes, and overlays, and reports which thing was hit. Paths are recomputed
  // from boxes on every render so a later tween can move boxes without morphing
  // path strings.
  import AnnotationText from "./AnnotationText.svelte";
  import DiagramConnectionBody from "./DiagramConnectionBody.svelte";
  import DiagramNodeBody from "./DiagramNodeBody.svelte";
  import DiagramTag from "./DiagramTag.svelte";
  import { selectionMark } from "./selectionTransition";
  import Outline from "./primitives/Outline.svelte";
  import Pin from "./primitives/Pin.svelte";
  import {
    BOLD,
    cornerSquare,
    EMPHASIS,
    HAIRLINE,
    SPOTLIGHT,
  } from "./primitives/stroke";
  import {
    annotationBounds,
    computeDirectionalHandles,
    computeResizeHandles,
    computeVisibleConnections,
    arrowheadPoints,
    connectionLabelPoint,
    elbowKnee,
    type PortTag,
    elbowPath,
    type Point,
    type ResizeHandle,
    roundedPath,
  } from "./geometry";
  import { resolveModelIcon } from "../../../../../iconHelper";
  import type {
    DiagramEdge,
    DiagramLine,
    DiagramNode,
    DiagramScene,
    DiagramTone,
  } from "./scene";
  import { boxesByIndex, layoutScenePorts, portEdgeSummary } from "./scene";
  import { tagWidth } from "./tag";
  import { colorToSvgStroke } from "./visuals";

  // Same hit-area sizes the modeling page used before this canvas existed.
  const CORNER_HANDLE_SIZE = 10;
  const EDGE_HANDLE_THICKNESS = 6;

  /** Lines that are no connections: how round their corners are, how faint a
   * guide is, and the size of the open tip that the others end in. */
  const LINE_RADIUS = 10;
  const GUIDE_OPACITY = 0.7;
  const OPEN_TIP = { side: 4, height: 5 };
  /** The tip is a path of its own, so that the dashes don't break it up. */
  function linePaths({ kind, points }: DiagramLine): {
    line: string;
    tip?: string;
  } {
    const line = roundedPath(points, LINE_RADIUS);
    const end = points.at(-1);
    if (kind === "guide" || !end) return { line };
    const at = (x: number, y: number) =>
      `${String(end.x + x)},${String(end.y + y)}`;
    const { side, height } = OPEN_TIP;
    return {
      line,
      tip: `M ${at(-side, -height)} L ${at(0, 0)} L ${at(side, -height)}`,
    };
  }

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
    onPortPointerDown,
    onPortDragStart,
    onResizePointerDown,
    onEdgeClick,
    onEdgeContextMenu,
    edgeLabel,
    onNotePointerDown,
    onNoteDblClick,
    onNoteContextMenu,
    onNoteResizePointerDown,
    frozen = false,
    revealAllPorts = false,
    /** Indexes of nodes a move/resize gesture is transforming: their bodies
     * render half-transparent (200ms fade both ways). Read-only hosts leave
     * it empty. */
    translucentNodeIds = new Set<number>(),
    extrusionDepth = 0,
    extrusionOpacity = 1,
    extrusionSpinDeg = 0,
  }: {
    scene: DiagramScene;
    /** Prefix for the arrow markers, so two canvases on one page do not share an id. */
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
    /** Show every port regardless of connections — set while a connection drag
     * is in progress so drop targets stay visible. Resting state shows only
     * ports a drawn edge names. */
    revealAllPorts?: boolean | undefined;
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

  let selectedMarkerId = $derived(`${markerId}-selected`);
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

  // Everything below is derived once per scene, and a transition hands over
  // a new scene every frame: keep each piece computed once per render and
  // shared, never recomputed per node or per edge. Plain maps, not
  // SvelteMaps: each derived replaces its map wholesale and nobody mutates
  // one, so per-entry signals would be pure overhead.
  let boxes = $derived(boxesByIndex(scene.nodes));

  // Ports placed once per node: the node-local spots the port layer draws
  // and the world-space anchors edges follow (node index → port label →
  // { x, y, side }).
  let portLayout = $derived(layoutScenePorts(scene.nodes));
  let portWorldByNode = $derived(portLayout.anchors);

  let visibleEdges = $derived.by(() =>
    computeVisibleConnections(
      scene.edges,
      (index) => boxes.get(index),
      (index, portLabel) => portWorldByNode.get(index)?.get(portLabel),
    ),
  );

  // Which ports drawn edges name, how faded, and which selected edges name,
  // for every node in one pass over the edges.
  let portEdges = $derived(
    portEdgeSummary(visibleEdges.map((visible) => visible.conn)),
  );
  const NO_PORT_EDGES = {
    used: new Set<string>(),
    fades: new Map<string, number>(),
    selected: new Set<string>(),
  };

  // The label tag a connection end's port draws, so the connection label can
  // keep clear of it (see connectionLabelPoint).
  function portTag(
    index: number,
    portLabel: string | undefined,
  ): PortTag | undefined {
    if (portLabel === undefined) return undefined;
    const port = portWorldByNode.get(index)?.get(portLabel);
    return port && { side: port.side, width: tagWidth(portLabel) };
  }

  const TONES: Record<DiagramTone, string> = {
    accent: "var(--accent)",
    warning: "var(--warning)",
  };
  function toneColor(tone: DiagramTone | undefined): string {
    return tone ? TONES[tone] : "var(--line-strong)";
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

  // What each edge is drawn from. Its name keeps clear of the port tags and
  // arrowheads at the ends. Between pins it stays in the very middle, where
  // the lines from and to other connections meet it.
  interface DrawnEdge {
    conn: DiagramEdge;
    path: string;
    heads: string[];
    /** Middle of the name. */
    name: Point;
  }
  let drawnEdges = $derived(
    visibleEdges.map(
      ({ conn, a, b, orientation, endOrientation }): DrawnEdge => {
        const arrow = conn.noArrow !== true;
        const ends = {
          a: portTag(conn.from, conn.fromPort),
          b: portTag(conn.to, conn.toPort),
          arrowA:
            arrow && (conn.reverseArrow === true || conn.doubleArrow === true),
          arrowB:
            arrow && (conn.doubleArrow === true || conn.reverseArrow !== true),
        };
        return {
          conn,
          path: elbowPath(
            a.x,
            a.y,
            b.x,
            b.y,
            orientation,
            10,
            endOrientation,
            elbowKnee(a, b, orientation, endOrientation, ends),
          ),
          // Marker heads would be painted in their own viewport and ignore the
          // group's opacity, so a fading connection would leave a solid arrow
          // behind. These are drawn in the same group as the line.
          heads: [
            ...(ends.arrowB ? [arrowheadPoints(b, a, endOrientation)] : []),
            ...(ends.arrowA ? [arrowheadPoints(a, b, orientation)] : []),
          ],
          name: connectionLabelPoint(
            a,
            b,
            orientation,
            endOrientation,
            conn.pins ? undefined : ends,
          ),
        };
      },
    ),
  );

  function worldPoint(
    node: DiagramNode,
    local: { x: number; y: number },
  ): { x: number; y: number } {
    return { x: node.box.x + local.x, y: node.box.y + local.y };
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
  <marker
    id={selectedMarkerId}
    markerWidth="8"
    markerHeight="6"
    refX="8"
    refY="3"
    orient="auto"
  >
    <polygon points="0 0, 8 3, 0 6" fill="var(--accent)" />
  </marker>
</defs>

{#snippet nodeGraphic(node: DiagramNode)}
  {const showConnect = $derived(
    node.handles === "connect" || node.handles === "both",
  )}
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
    onmouseenter={onNodeHover
      ? (event) => onNodeHover?.(node.index, event)
      : undefined}
    onmousemove={onNodeHover
      ? (event) => onNodeHover?.(node.index, event)
      : undefined}
    onmouseleave={onNodeHover
      ? (event) => onNodeHover?.(null, event)
      : undefined}
  >
    {#if node.title}<title>{node.title}</title>{/if}
    <DiagramNodeBody
      label={node.label}
      width={node.box.width}
      height={node.box.height}
      slabDepth={extrusionDepth}
      slabOpacity={extrusionOpacity}
      slabSpinDeg={extrusionSpinDeg}
      textAlign={node.box.textAlign}
      fontSize={node.box.fontSize}
      labelTween={node.labelTween}
      icon={resolveModelIcon(node.icon)?.icon ?? null}
      color={node.color}
      border={node.border}
      font={node.font}
      selected={node.selected}
      translucent={translucentNodeIds.has(node.index)}
    />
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
    {#if showConnect}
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

{#each scene.nodes as node (node.id)}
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
        onmouseenter={onNodeHover
          ? (event) => onNodeHover?.(node.index, event)
          : undefined}
        onmousemove={onNodeHover
          ? (event) => onNodeHover?.(node.index, event)
          : undefined}
        onmouseleave={onNodeHover
          ? (event) => onNodeHover?.(null, event)
          : undefined}
      >
        {@render nodeGraphic(node)}
      </a>
    </g>
  {:else}
    {@render nodeGraphic(node)}
  {/if}
{/each}

{#each scene.lines ?? [] as line (line.id)}
  {const guide = $derived(line.kind === "guide")}
  {const paths = $derived(linePaths(line))}
  <g
    data-testid="diagram-{line.kind}"
    stroke={toneColor(line.tone)}
    stroke-width={line.tone === "accent" && !guide ? EMPHASIS : HAIRLINE}
    fill="none"
    opacity={guide ? (line.opacity ?? 1) * GUIDE_OPACITY : fade(line.opacity)}
    style="pointer-events: none"
  >
    <path d={paths.line} stroke-dasharray={guide ? "1 4" : "4 4"} />
    {#if paths.tip}<path d={paths.tip} />{/if}
  </g>
{/each}

{#snippet edgeGraphic({ conn, path, heads, name }: DrawnEdge)}
  <DiagramConnectionBody
    edge={conn}
    {path}
    {heads}
    x={name.x}
    y={name.y}
    color={edgeColor(conn)}
    interactive={edgeInteractive}
    focusFrame={edgeLabel !== undefined}
  />
{/snippet}

<!--
  Connections are drawn after nodes so arrows and labels are never hidden
  behind an opaque node fill. A route may still cross an unrelated node;
  dodging nodes is a separate routing change.
-->
{#each drawnEdges as edge (edge.conn.id)}
  {const { conn } = $derived(edge)}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <g
    data-testid="diagram-edge"
    opacity={fade(conn.opacity)}
    stroke-width={conn.selected || conn.realizing ? EMPHASIS : HAIRLINE}
    style:pointer-events={frozen || fade(conn.opacity) !== undefined
      ? "none"
      : undefined}
    class={[
      edgeInteractive && "cursor-pointer",
      conn.selected && "diagram-edge--highlighted",
      conn.realizing && "diagram-edge--realizing",
    ]}
    onclick={onEdgeClick ? (event) => onEdgeClick?.(event, conn) : undefined}
    oncontextmenu={onEdgeContextMenu
      ? (event) => onEdgeContextMenu?.(event, conn.label)
      : undefined}
    {@attach conn.realizing && startPulses}
  >
    {#if conn.title}<title>{conn.title}</title>{/if}
    {#if edgeLabel}
      <g
        class="diagram-edge-button"
        role="button"
        tabindex="0"
        aria-label={edgeLabel(conn)}
        aria-pressed={conn.selected}
        onkeydown={pressEdge}
      >
        {@render edgeGraphic(edge)}
      </g>
    {:else}
      {@render edgeGraphic(edge)}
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
  layer re-draws ports on top of every edge.

  Visibility: a label shows for every port a drawn edge names, every port
  the view marks as shown (`port.visible`, e.g. a public-interface view),
  and while a connection drag reveals all drop targets — other ports stay
  hidden. The dot (hit area + dot) is an editing affordance and shows only
  for those labelled ports when their component is selected, or when a
  selected connection names that port, or while a drag reveals all drop
  targets. Positions stay stable (computed from all ports)
  so showing or hiding labels never reflows the outline.

  Fading: the port rides its naming edges' tween opacity (strongest wins),
  multiplied by the node's own fade — so during view transitions added
  ports fade in with their arriving edge and removed ones fade out with
  their leaving edge, instead of blinking at a transition boundary. A shown
  port stays regardless of its edges, so it rides the node's fade and its
  own (a port shown in only one of the two views fades in or out).
-->
{#each portLayout.perNode as { node, ports: allPortPositions, shown: shownPortLabels, fades: shownPortFades } (node.id)}
  {const edgeInfo = $derived(portEdges.get(node.index) ?? NO_PORT_EDGES)}
  {const usedPortLabels = $derived(edgeInfo.used)}
  {const portFades = $derived(edgeInfo.fades)}
  {const selectedPortLabels = $derived(edgeInfo.selected)}
  {#each allPortPositions as port (port.label)}
    {const portKey = $derived(`${String(node.index)}:${port.label}`)}
    {const hovered = $derived(hoveredPortKey === portKey)}
    {const world = $derived(worldPoint(node, port))}
    {const shown = $derived(shownPortLabels.has(port.label))}
    {const labelled = $derived(shown || usedPortLabels.has(port.label))}
    {const labelVisible = $derived(revealAllPorts || labelled)}
    {const dotVisible = $derived(
      portsInteractive &&
        (revealAllPorts ||
          (labelled && (node.selected || selectedPortLabels.has(port.label)))),
    )}
    {const portOpacity = $derived(
      (node.opacity ?? 1) *
        (shown
          ? (shownPortFades.get(port.label) ?? 1)
          : (portFades.get(port.label) ?? 1)),
    )}
    {#if labelVisible || dotVisible}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <g
        data-testid="diagram-port"
        data-node-id={node.id}
        transform="translate({world.x}, {world.y})"
        opacity={fade(portOpacity)}
        style:pointer-events={frozen || fade(portOpacity) !== undefined
          ? "none"
          : undefined}
      >
        {#if labelVisible}
          <!-- Outlined like the component it belongs to. -->
          <DiagramTag
            label={port.label}
            side={port.side}
            stroke={colorToSvgStroke(node.color) ?? "var(--line-strong)"}
          />
        {/if}
        {#if dotVisible}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <circle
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
                onPortPointerDown?.(event, node.index, port.label, world);
              } else if (onPortDragStart) {
                onPortDragStart(event, node.index, port.label);
              } else {
                onPortPointerDown?.(event, node.index, port.label, world);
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
            fill={hovered ? "var(--accent)" : "var(--bg)"}
            stroke={hovered ? "var(--accent)" : "var(--line-strong)"}
            style="pointer-events: none; transition: fill 100ms ease-out, stroke 100ms ease-out"
          />
        {/if}
      </g>
    {/if}
  {/each}
{/each}

{#each scene.notes as note (note.id)}
  {const hit = $derived(annotationBounds(note))}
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
    <AnnotationText
      text={note.text}
      x={note.x}
      y={note.y}
      scale={note.scale}
      fill={note.selected ? "var(--accent)" : "var(--ink)"}
      linksNeedModifier={notesInteractive}
    />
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
      d={elbowPath(
        overlay.from.x,
        overlay.from.y,
        overlay.to.x,
        overlay.to.y,
        overlay.orientation,
      )}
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
