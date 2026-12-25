<svelte:options namespace="svg" />

<script lang="ts">
  // Thread pins over a drawn view (proposal 0007, task 0007.7): one marker
  // per thread, on its node's spot, its connection's label point, or where
  // the server last saw it. An SVG fragment like DiagramCanvas, drawn right
  // after it inside the same camera so pins sit in world space.
  import { Tween } from "svelte/motion";
  import { fade } from "svelte/transition";
  import { getTransitionMs } from "../../../../../TransitionState.svelte";
  import { prefersReducedMotion } from "./blend";
  import { computeVisibleConnections, connectionLabelPoint } from "./geometry";
  import { boxesByIndex, layoutScenePorts, type DiagramScene } from "./scene";
  import { tagWidth } from "./tag";
  import {
    anchorAt,
    nodeKey,
    pinPoint,
    type PinBox,
    type Thread,
  } from "../../../../../threads/threads";

  import {
    NEW_THREAD,
    type NewThread,
  } from "../../../../../threads/threadsUi.svelte";
  import type { ProjectThreads } from "../../../../../threads/projectThreads.svelte";
  import ThreadPin from "../../../../../components/threads/ThreadPin.svelte";
  export interface PlaceHit {
    at: { x: number; y: number };
    node: { key: string; box: PinBox } | null;
    connection: string | null;
  }

  let {
    scene,
    visible,
    showResolved,
    opacity,
    threads,
    store,
    newThread = null,
    startedId = null,
    previewId,
    onPreview,
    selectedId = null,
    me,
    canComment,
    onPinClick,
    onCommentMenu,
  }: {
    scene: DiagramScene;
    visible: boolean;
    showResolved: boolean;
    opacity: number;
    /** The view's threads to pin. */
    threads: readonly Thread[];
    /** The project's threads the pins change. */
    store: ProjectThreads;
    /** The thread being written on this view, pinned like the others. */
    newThread?: NewThread | null;
    /** The thread the last new one became. */
    startedId?: number | null;
    /** The open thread, drawn raised. */
    previewId: number | null;
    onPreview: () => void;
    selectedId?: number | null;
    me: string | null;
    canComment: boolean;
    onPinClick?: ((id: number) => void) | undefined;
    onCommentMenu?: ((event: MouseEvent, hit: PlaceHit) => void) | undefined;
  } = $props();

  const EDGE_REACH = 14;
  let boxes = $derived(boxesByIndex(scene.nodes));
  let nodeBoxes = $derived(
    new Map(scene.nodes.map((node) => [nodeKey(node.id), node.box] as const)),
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
        return port && { side: port.side, width: tagWidth(label) };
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

  function fadeDuration() {
    return prefersReducedMotion() ? 0 : Math.min(150, getTransitionMs());
  }

  // Animate the filter, not changes to individual threads. Keep both the
  // outline and button mounted until the last frame of the fade-out.
  const resolvedFade = Tween.of<number>(() => (showResolved ? 1 : 0), {
    duration: (from, to) => fadeDuration() * Math.abs(to - from),
  });
  let renderResolved = $derived(showResolved || resolvedFade.current > 0);

  // A direct link may open a resolved discussion. Keep its positioning
  // anchor while the preview is open even if resolved pins are hidden.
  let linkedResolved = $state<number | null>(null);
  let pins = $derived(
    [...threads, ...(newThread ? [newThread.thread] : [])]
      .filter(
        (thread) =>
          renderResolved ||
          thread.resolvedAt === null ||
          thread.id === previewId ||
          thread.id === linkedResolved,
      )
      .map((thread) => ({
        thread,
        point: pinPoint(thread, nodeBoxes, edgePoints),
        count: thread.comments.filter((comment) => comment.body !== null)
          .length,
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

  function nodeAt(at: { x: number; y: number }): PlaceHit["node"] {
    // Nodes are in paint order: the last one containing the point is the
    // innermost drawn on top.
    const node = scene.nodes.findLast(
      ({ box }) =>
        at.x >= box.x &&
        at.x <= box.x + box.width &&
        at.y >= box.y &&
        at.y <= box.y + box.height,
    );
    return node ? { key: node.id, box: node.box } : null;
  }

  // Dragging off a component leaves the pin at the exact drop position,
  // even when a connection passes nearby.
  function dropAnchor(at: { x: number; y: number }) {
    const node = nodeAt(at);
    return anchorAt(at, node ? { kind: "node", ...node } : null);
  }

  /** What the world point `at` lands on. */
  export function hitAt(at: { x: number; y: number }): PlaceHit {
    const node = nodeAt(at);
    if (node) return { at, node, connection: null };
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

  // A read-only host has no editor menu. Listen on the owning SVG so ordinary
  // clicks and navigation still reach the diagram beneath the pins.
  function listen(group: SVGGElement) {
    const svg = group.ownerSVGElement;
    if (!svg) return;
    function menu(event: MouseEvent) {
      const matrix = group.getScreenCTM();
      if (!matrix || !onCommentMenu) return;
      event.preventDefault();
      const { x, y } = new DOMPoint(
        event.clientX,
        event.clientY,
      ).matrixTransform(matrix.inverse());
      onCommentMenu(event, hitAt({ x, y }));
    }
    svg.addEventListener("contextmenu", menu);
    return () => svg.removeEventListener("contextmenu", menu);
  }
</script>

{#if onCommentMenu}<g {@attach listen}></g>{/if}
<!-- The view tween and toolbar fade control separate opacity values. -->
<g {opacity} pointer-events={!visible || opacity < 1 ? "none" : "auto"}>
  {#if visible}
    <g
      transition:fade={{
        duration: fadeDuration(),
      }}
    >
      {#each pins as { thread, point, count } (thread.id === startedId ? NEW_THREAD : thread.id)}
        {const resolved = $derived(thread.resolvedAt !== null)}
        {const resolvedPin = $derived(resolved && renderResolved)}
        <g
          opacity={resolvedPin ? resolvedFade.current : 1}
          pointer-events={resolvedPin && !showResolved ? "none" : undefined}
        >
          <ThreadPin
            {thread}
            {store}
            newThread={thread.id === NEW_THREAD ? newThread : null}
            {point}
            onDrop={thread.id !== NEW_THREAD &&
            canComment &&
            me !== null &&
            thread.author?.handle === me &&
            visible &&
            opacity === 1
              ? dropAnchor
              : undefined}
            showResolved={renderResolved}
            {count}
            preview={opacity === 1 && previewId === thread.id}
            onPreview={() => {
              linkedResolved = thread.resolvedAt === null ? null : thread.id;
              onPreview();
            }}
            onDismiss={() => {
              if (linkedResolved === thread.id) linkedResolved = null;
            }}
            selected={thread.id === selectedId}
            {canComment}
            onManage={onPinClick}
          />
        </g>
      {/each}
    </g>
  {/if}
</g>
