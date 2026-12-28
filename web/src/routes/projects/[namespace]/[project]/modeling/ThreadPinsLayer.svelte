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
  import { drawingOf } from "./drawing";
  import type { DiagramScene } from "./scene";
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

  /** How far from a connection's line the pointer still means it. */
  const EDGE_REACH = 14;
  let nodeBoxes = $derived(
    new Map(scene.nodes.map((node) => [nodeKey(node.id), node.box] as const)),
  );
  let edges = $derived(drawingOf(scene).edges);
  // Pins sit on the middle of a connection's name.
  let edgePoints = $derived(
    new Map(edges.map(({ edge, name }) => [edge.label, name] as const)),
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

  function edgeAt(at: { x: number; y: number }): string | null {
    const canvas = document.createElement("canvas").getContext("2d");
    if (!canvas) return null;
    canvas.lineWidth = 2 * EDGE_REACH;
    canvas.lineCap = "round";
    const hit = edges.find(({ path }) =>
      canvas.isPointInStroke(new Path2D(path), at.x, at.y),
    );
    return hit?.edge.label ?? null;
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
    return { at, node: null, connection: edgeAt(at) };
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
