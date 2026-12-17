<svelte:options namespace="svg" />

<script lang="ts">
  // Thread pins over a drawn view (proposal 0007, task 0007.7): one marker
  // per thread, on its node's spot, its connection's label point, or where
  // the server last saw it. An SVG fragment like DiagramCanvas, drawn right
  // after it inside the same camera so pins sit in world space.
  //
  // While `placing`, a transparent sheet over the whole canvas takes the
  // next click instead of the diagram and reports what it landed on: the
  // innermost node under it (with its box), else a connection near it, else
  // nothing, plus the world point.
  import {
    computeVisibleConnections,
    connectionLabelPoint,
    portTagWidth,
  } from "./geometry";
  import { boxesByIndex, layoutScenePorts, type DiagramScene } from "./scene";
  import {
    pinPoint,
    type PinBox,
    type Thread,
  } from "../../../../../threads/threads";

  import ThreadPin from "../../../../../components/threads/ThreadPin.svelte";
  /** What a placing click landed on. */
  export interface PlaceHit {
    at: { x: number; y: number };
    node: { key: string; box: PinBox } | null;
    connection: string | null;
  }

  let {
    scene,
    zoom,
    threads,
    previewId,
    onPreview,
    selectedId = null,
    placing = false,
    onPinClick,
    onPlace,
  }: {
    scene: DiagramScene;
    zoom: number;
    /** The view's threads to pin. */
    threads: readonly Thread[];
    /** The open thread, drawn raised. */
    previewId: number | null;
    onPreview: () => void;
    selectedId?: number | null;
    /** Take the next click as a new thread's spot. */
    placing?: boolean;
    onPinClick?: ((id: number) => void) | undefined;
    onPlace?: ((hit: PlaceHit) => void) | undefined;
  } = $props();

  const EDGE_REACH = 14;
  let boxes = $derived(boxesByIndex(scene.nodes));
  let nodeBoxes = $derived(
    new Map(
      scene.nodes.map(
        (node) => [node.id.replace(/^\//, ""), node.box] as const,
      ),
    ),
  );
  let ports = $derived(layoutScenePorts(scene.nodes).anchors);

  // Each drawn connection's label point and its two ends, by label: pins
  // sit on the label point; clicks find the elbow between the ends.
  let edges = $derived(
    computeVisibleConnections(
      scene.edges,
      (index) => boxes.get(index),
      (index, label) => ports.get(index)?.get(label),
    ).map(({ conn, a, b, orientation, endOrientation }) => {
      const tag = (index: number, label: string | undefined) => {
        if (label === undefined) return undefined;
        const port = ports.get(index)?.get(label);
        return port && { side: port.side, width: portTagWidth(label) };
      };
      const point = connectionLabelPoint(a, b, orientation, endOrientation, {
        a: tag(conn.from, conn.fromPort),
        b: tag(conn.to, conn.toPort),
      });
      return { label: conn.label, a, b, point, orientation };
    }),
  );
  let edgePoints = $derived(
    new Map(edges.map((edge) => [edge.label, edge.point] as const)),
  );

  let pins = $derived(
    threads.map((thread) => ({
      thread,
      point: pinPoint(thread, nodeBoxes, edgePoints),
      count: thread.comments.filter((comment) => comment.body !== null).length,
    })),
  );

  /** Distance from `p` to the segment `a`–`b`. */
  function toSegment(
    p: { x: number; y: number },
    a: { x: number; y: number },
    b: { x: number; y: number },
  ): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const t =
      length === 0
        ? 0
        : Math.max(
            0,
            Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length),
          );
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  /** What the world point `at` lands on. */
  function hitAt(at: { x: number; y: number }): PlaceHit {
    // Nodes are in paint order: the last one containing the point is the
    // innermost drawn on top.
    const node = scene.nodes.findLast(
      ({ box }) =>
        at.x >= box.x &&
        at.x <= box.x + box.width &&
        at.y >= box.y &&
        at.y <= box.y + box.height,
    );
    if (node) {
      return { at, node: { key: node.id, box: node.box }, connection: null };
    }
    const edge = edges.find(({ a, b, orientation }) => {
      const knee =
        orientation === "horizontal" ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const kneeA =
        orientation === "horizontal"
          ? { x: mid.x, y: a.y }
          : { x: a.x, y: mid.y };
      const kneeB =
        orientation === "horizontal"
          ? { x: mid.x, y: b.y }
          : { x: b.x, y: mid.y };
      return (
        Math.min(
          toSegment(at, a, kneeA),
          toSegment(at, kneeA, kneeB),
          toSegment(at, kneeB, b),
          toSegment(at, a, knee),
          toSegment(at, knee, b),
        ) <= EDGE_REACH
      );
    });
    return { at, node: null, connection: edge?.label ?? null };
  }

  /** The world point of a mouse event on an element inside the camera. */
  function worldPoint(event: MouseEvent): { x: number; y: number } | null {
    const target = event.currentTarget as SVGGraphicsElement | null;
    const matrix = target?.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
    return { x: point.x, y: point.y };
  }

  function place(event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    const at = worldPoint(event);
    if (at) onPlace?.(hitAt(at));
  }
</script>

{#if placing}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <rect
    data-testid="thread-place-sheet"
    x={-1e6}
    y={-1e6}
    width={2e6}
    height={2e6}
    fill="transparent"
    style="cursor: crosshair"
    onmousedown={(event) => {
      event.stopPropagation();
    }}
    onclick={place}
  />
{/if}

{#each pins as { thread, point, count } (thread.id)}
  <g transform="translate({point.x} {point.y}) scale({1 / zoom})">
    <foreignObject
      x="-24"
      y="-24"
      width="48"
      height="48"
      pointer-events={placing ? "none" : "auto"}
    >
      <ThreadPin
        {thread}
        {count}
        preview={previewId === thread.id}
        {onPreview}
        selected={thread.id === selectedId}
        onManage={onPinClick}
      />
    </foreignObject>
  </g>
{/each}
