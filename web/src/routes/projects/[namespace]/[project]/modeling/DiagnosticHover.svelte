<script lang="ts">
  import { onDestroy } from "svelte";
  import { builtin } from "../../../../../iconHelper";
  import {
    HOVER_REST_MS,
    screenZoom,
  } from "../../../../../components/hoverRest";
  import DiagnosticRow from "../../../../../components/DiagnosticRow.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { HAIRLINE } from "./primitives/stroke";
  import type { DiagramNode, DiagramScene } from "./scene";
  import type { DrawnEdge } from "./drawing";

  let {
    scene,
    disabled,
    width,
    height,
  }: {
    scene: DiagramScene;
    disabled: boolean;
    width: number;
    height: number;
  } = $props();

  type Anchor = {
    kind: "node" | "horizontal" | "vertical";
    id: string;
    left: number;
    right: number;
    top: number;
    bottom: number;
    stroke: number;
  };
  let active = $state.raw<Anchor | null>(null);
  let cardWidth = $state(0);
  let cardHeight = $state(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let card: HTMLElement | undefined = $state();
  // Re-read the current scene so edits never leave stale diagnostics on screen.
  const item = $derived(
    active?.kind === "node"
      ? scene.nodes.find((node) => node.id === active?.id)
      : active
        ? scene.edges.find((edge) => edge.id === active?.id)
        : undefined,
  );

  const rows = $derived(
    item &&
      ("box" in item
        ? scene.findings?.nodes.get(item.index)
        : scene.findings?.edges.get(item.connection)),
  );

  export function dismiss() {
    clearTimeout(timer);
    active = null;
  }

  $effect(() => {
    if (disabled || (active && !rows)) dismiss();
  });
  onDestroy(() => clearTimeout(timer));

  function stay() {
    clearTimeout(timer);
  }

  function leave() {
    stay();
    // Allow crossing the gap between the diagram and the links.
    timer = setTimeout(() => {
      if (!card?.matches(":hover, :focus-within")) dismiss();
    }, 240);
  }

  export function hover(
    element: DiagramNode | DrawnEdge | null,
    event: MouseEvent,
  ) {
    if (!element) {
      leave();
      return;
    }
    if (disabled || event.buttons) return;
    const group = event.currentTarget;
    if (!(group instanceof SVGGElement)) return;
    const container = group.ownerSVGElement?.parentElement;
    if (!container) return;
    stay();
    const kind =
      "box" in element
        ? "node"
        : element.verticalAtLabel
          ? "vertical"
          : "horizontal";
    const id = "box" in element ? element.id : element.edge.id;
    if (active?.kind === kind && active.id === id) return;
    const stroke = HAIRLINE * screenZoom(event);
    timer = setTimeout(() => {
      if (!group.isConnected || disabled) return;
      const bounds = container.getBoundingClientRect();
      // The label itself receives the event. A node's group also contains
      // resize handles, so anchor to its outline instead.
      const rect = (
        kind === "node" ? group.querySelector(".diagram-node-box") : group
      )?.getBoundingClientRect();
      if (!rect) return;
      const oversized = kind === "node" && rect.width >= bounds.width * 0.6;
      active = {
        kind,
        stroke,
        id,
        left: (oversized ? event.clientX : rect.left) - bounds.left,
        right: (oversized ? event.clientX : rect.right) - bounds.left,
        top:
          (oversized ? event.clientY : Math.max(bounds.top, rect.top)) -
          bounds.top,
        bottom:
          (oversized ? event.clientY : Math.min(bounds.bottom, rect.bottom)) -
          bounds.top,
      };
    }, HOVER_REST_MS);
  }

  const gap = 18;
  // Give the label the full gap on the side with more room. Long lists
  // scroll inside the card instead of covering the line.
  const maxWidth = $derived(
    active?.kind === "vertical"
      ? Math.max(200, Math.max(active.left, width - active.right) - gap)
      : width,
  );
  const maxHeight = $derived(
    active?.kind === "horizontal"
      ? Math.max(100, Math.max(active.top, height - active.bottom) - gap)
      : height,
  );
  const position = $derived.by(() => {
    if (!active) return { x: 0, y: 0 };
    const { left, right, top, bottom } = active;
    const maxX = width - cardWidth;
    const maxY = height - cardHeight;
    const roomRight = width - right;
    const roomBelow = height - bottom;
    const beside =
      active.kind === "vertical" ||
      (active.kind === "node" && Math.max(left, roomRight) >= cardWidth + gap);
    let x = (left + right - cardWidth) / 2;
    let y = (top + bottom - cardHeight) / 2;
    if (beside) {
      const useRight =
        active.kind === "node"
          ? roomRight >= cardWidth + gap
          : roomRight >= left;
      x = useRight ? right + gap : left - cardWidth - gap;
    } else {
      y = roomBelow >= top ? bottom + gap : top - cardHeight - gap;
    }
    x = Math.max(0, Math.min(maxX, x));
    y = Math.max(0, Math.min(maxY, y));

    // Join the card to the target like a comment thread. In a cramped
    // canvas the card can overlap its target, leaving no gap to bridge.
    const { stroke } = active;
    if (x >= right || x + cardWidth <= left) {
      return {
        x,
        y,
        joint: {
          x: x >= right ? right : x + cardWidth,
          y: (top + bottom - stroke) / 2,
          width: x >= right ? x - right : left - x - cardWidth,
          height: stroke,
        },
      };
    }
    if (y >= bottom || y + cardHeight <= top) {
      return {
        x,
        y,
        joint: {
          x: (left + right - stroke) / 2,
          y: y >= bottom ? bottom : y + cardHeight,
          width: stroke,
          height: y >= bottom ? y - bottom : top - y - cardHeight,
        },
      };
    }
    return { x, y };
  });
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === "Escape") dismiss();
  }}
  onblur={dismiss}
/>

{#if item && rows}
  {#if position.joint}
    <div
      class="pointer-events-none absolute z-20 bg-line-strong"
      style:left="{position.joint.x}px"
      style:top="{position.joint.y}px"
      style:width="{position.joint.width}px"
      style:height="{position.joint.height}px"
    ></div>
  {/if}
  <section
    bind:this={card}
    bind:offsetWidth={cardWidth}
    bind:offsetHeight={cardHeight}
    aria-label="Diagnostics"
    data-testid="diagram-diagnostics"
    class="popup absolute z-20 select-text"
    style:max-width="min(100%, {maxWidth}px)"
    style:max-height="min(100%, 22rem, {maxHeight}px)"
    style:left="{position.x}px"
    style:top="{position.y}px"
    onmouseenter={stay}
    onmouseleave={leave}
    onfocusin={stay}
    onfocusout={leave}
  >
    <header class="popup-header">
      <Icon icon={builtin("triangle-exclamation-point")} class="size-4" />
      <span class="min-w-0 flex-1 truncate">{item.label}</span>
      <button
        type="button"
        class="btn btn-ghost btn-square btn-xs"
        aria-label="Close diagnostics"
        title="Close diagnostics"
        onclick={dismiss}
      >
        <Icon icon={builtin("x")} class="size-4" />
      </button>
    </header>
    <ul class="overflow-auto overscroll-contain py-1">
      {#each rows as diagnostic, i (i)}
        <DiagnosticRow {diagnostic} wrap />
      {/each}
    </ul>
  </section>
{/if}
