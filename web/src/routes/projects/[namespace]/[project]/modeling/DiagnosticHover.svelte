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
  import type { DiagramNode, DiagramEdge, DiagramScene } from "./scene";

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
    kind: "node" | "edge";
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
    element: DiagramNode | DiagramEdge | null,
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
    const kind = "box" in element ? "node" : "edge";
    if (active?.kind === kind && active.id === element.id) return;
    const { clientX, clientY } = event;
    const stroke = HAIRLINE * screenZoom(event);
    timer = setTimeout(() => {
      if (!group.isConnected || disabled) return;
      const bounds = container.getBoundingClientRect();
      // Anchor to the visible box (excluding resize handles) or label.
      // For a route or an oversized box, stay near the pointer.
      const rect = group
        .querySelector(
          kind === "node" ? ".diagram-node-box" : ".diagram-connection-label",
        )
        ?.getBoundingClientRect();
      const beside =
        rect &&
        rect.width < bounds.width * 0.6 &&
        (kind === "node" ||
          (clientX >= rect.left &&
            clientX <= rect.right &&
            clientY >= rect.top &&
            clientY <= rect.bottom));
      active = {
        kind,
        stroke,
        id: element.id,
        left: (beside ? rect.left : clientX) - bounds.left,
        right: (beside ? rect.right : clientX) - bounds.left,
        top: (beside ? Math.max(bounds.top, rect.top) : clientY) - bounds.top,
        bottom:
          (beside ? Math.min(bounds.bottom, rect.bottom) : clientY) -
          bounds.top,
      };
    }, HOVER_REST_MS);
  }

  const gap = 18;
  const position = $derived.by(() => {
    if (!active) return { x: 0, y: 0 };
    const { left, right, top, bottom } = active;
    const maxX = width - cardWidth;
    const maxY = height - cardHeight;
    let x = right + gap;
    let y = (top + bottom - cardHeight) / 2;
    if (x > maxX) {
      x = left - cardWidth - gap;
      // In a narrow pane the only free space may be above or below.
      if (x < 0) {
        x = (left + right - cardWidth) / 2;
        y = height - bottom >= top ? bottom + gap : top - cardHeight - gap;
      }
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
          width: gap,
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
    class="popup absolute z-20 max-w-full max-h-[min(100%,22rem)] select-text"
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
