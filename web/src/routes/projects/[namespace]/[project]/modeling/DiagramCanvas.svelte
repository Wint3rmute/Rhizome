<svelte:options namespace="svg" />

<script lang="ts">
  // The one SVG fragment every Rhizome diagram is drawn with. It is not an
  // <svg>: the host owns the camera (viewBox, pan, zoom) and the pointer
  // handlers on that element. This component turns a scene into nodes, edges,
  // notes, and overlays, and reports which thing was hit. Paths are recomputed
  // from boxes on every render so a later tween can move boxes without morphing
  // path strings.
  import AnnotationText from "./AnnotationText.svelte";
  import DiagramConnectionLabel from "./DiagramConnectionLabel.svelte";
  import DiagramNodeBody from "./DiagramNodeBody.svelte";
  import DiagramPortLabel from "./DiagramPortLabel.svelte";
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
    ARROW_LENGTH,
    connectionLabelPoint,
    elbowKnee,
    portTagWidth,
    type PortTag,
    elbowPath,
    type ResizeHandle,
  } from "./geometry";
  import { resolveModelIcon } from "../../../../../iconHelper";
  import type { DiagramNode, DiagramScene } from "./scene";
  import { boxesByIndex, layoutScenePorts, portEdgeSummary } from "./scene";

  // Same hit-area sizes the modeling page used before this canvas existed.
  const CORNER_HANDLE_SIZE = 10;
  const EDGE_HANDLE_THICKNESS = 6;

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

  // Marker heads are painted in their own viewport and ignore the path's
  // opacity, so a fading connection would leave a solid arrow behind. The
  // head is drawn in the same group as the line; the last elbow segment
  // always arrives along the end-orientation axis.
  function arrowHead(
    tipX: number,
    tipY: number,
    dirX: number,
    dirY: number,
  ): string {
    const backX = tipX - dirX * ARROW_LENGTH;
    const backY = tipY - dirY * ARROW_LENGTH;
    const sideX = -dirY * 3;
    const sideY = dirX * 3;
    return `${tipX},${tipY} ${backX + sideX},${backY + sideY} ${backX - sideX},${
      backY - sideY
    }`;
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
    return port && { side: port.side, width: portTagWidth(portLabel) };
  }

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
              size={7}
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

<!--
  Connections are drawn after nodes so arrows and labels are never hidden
  behind an opaque node fill. A route may still cross an unrelated node;
  dodging nodes is a separate routing change.
-->
{#each visibleEdges as { conn, a, b, orientation, endOrientation } (conn.id)}
  {const drawsArrow = $derived(conn.noArrow !== true)}
  {const color = $derived(
    conn.selected
      ? "var(--accent)"
      : conn.realizing
        ? "currentColor"
        : "var(--line-strong)",
  )}
  {const tags = $derived({
    a: portTag(conn.from, conn.fromPort),
    b: portTag(conn.to, conn.toPort),
    arrowA:
      drawsArrow && (conn.reverseArrow === true || conn.doubleArrow === true),
    arrowB:
      drawsArrow && (conn.doubleArrow === true || conn.reverseArrow !== true),
  })}
  {const knee = $derived(elbowKnee(a, b, orientation, endOrientation, tags))}
  {const labelPoint = $derived(
    connectionLabelPoint(a, b, orientation, endOrientation, tags),
  )}
  {const path = $derived(
    elbowPath(a.x, a.y, b.x, b.y, orientation, 10, endOrientation, knee),
  )}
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
    {#if edgeInteractive}
      <path d={path} stroke="transparent" stroke-width="14" fill="none" />
    {/if}
    <path
      class="diagram-edge-line"
      d={path}
      stroke={color}
      stroke-dasharray={conn.selected ? undefined : "4 4"}
      fill="none"
      style={edgeInteractive ? undefined : "pointer-events: none"}
    />
    {#if conn.noArrow !== true}
      {#if conn.doubleArrow === true}
        <polygon
          class="diagram-edge-head"
          points={arrowHead(
            b.x,
            b.y,
            endOrientation === "horizontal" ? (b.x >= a.x ? 1 : -1) : 0,
            endOrientation === "vertical" ? (b.y >= a.y ? 1 : -1) : 0,
          )}
          fill={color}
          style="pointer-events: none"
        />
      {/if}
      <polygon
        class="diagram-edge-head"
        points={conn.reverseArrow === true || conn.doubleArrow === true
          ? arrowHead(
              a.x,
              a.y,
              orientation === "horizontal" ? (a.x >= b.x ? 1 : -1) : 0,
              orientation === "vertical" ? (a.y >= b.y ? 1 : -1) : 0,
            )
          : arrowHead(
              b.x,
              b.y,
              endOrientation === "horizontal" ? (b.x >= a.x ? 1 : -1) : 0,
              endOrientation === "vertical" ? (b.y >= a.y ? 1 : -1) : 0,
            )}
        fill={color}
        style="pointer-events: none"
      />
    {/if}
    <DiagramConnectionLabel
      label={conn.label}
      selected={conn.selected}
      {color}
      interactive={edgeInteractive}
      x={labelPoint.x}
      y={labelPoint.y}
    />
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
        transform="translate({world.x}, {world.y})"
        opacity={fade(portOpacity)}
        style:pointer-events={frozen || fade(portOpacity) !== undefined
          ? "none"
          : undefined}
      >
        {#if labelVisible}
          <DiagramPortLabel
            label={port.label}
            side={port.side}
            color={node.color}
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
            size={7}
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
  /* While a connection is selected, the ones that realize it pulse in yellow.
     They are drawn as heavy as the selected one and stay dashed. Yellow is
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
