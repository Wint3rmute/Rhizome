<script lang="ts">
  import { onDestroy } from "svelte";
  import type { ResolvedPathname } from "$app/types";
  import { HOVER_REST_MS } from "../../../../../components/hoverRest";
  import DiagnosticRow from "../../../../../components/DiagnosticRow.svelte";
  import PanelHeader from "../../../../../components/PanelHeader.svelte";
  import {
    codeLocationQuery,
    diagnosticLocation,
  } from "../../../../../components/diagnosticLocation";
  import type { Finding } from "./diagramDiagnostics";
  import type { DiagramNode, DiagramEdge, DiagramScene } from "./scene";

  let {
    scene,
    disabled,
    width,
    height,
    codeHref,
  }: {
    scene: DiagramScene;
    disabled: boolean;
    width: number;
    height: number;
    codeHref: ResolvedPathname;
  } = $props();

  type Anchor = {
    kind: "node" | "edge";
    id: string;
    left: number;
    right: number;
    top: number;
    bottom: number;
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
    timer = setTimeout(() => {
      if (!group.isConnected || disabled) return;
      const bounds = container.getBoundingClientRect();
      const rect = group.getBoundingClientRect();
      // A long route can span the whole screen. Anchor near the pointer.
      const beside = kind === "node" && rect.width < bounds.width * 0.6;
      active = {
        kind,
        id: element.id,
        left: (beside ? rect.left : clientX) - bounds.left,
        right: (beside ? rect.right : clientX) - bounds.left,
        top: (beside ? rect.top : clientY) - bounds.top,
        bottom: (beside ? rect.bottom : clientY) - bounds.top,
      };
    }, HOVER_REST_MS);
  }

  function location(row: Finding) {
    const source = diagnosticLocation(row);
    return (
      source && {
        label: source.label,
        href: `${codeHref}${codeLocationQuery(source)}` as ResolvedPathname,
      }
    );
  }

  const gap = 12;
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
    return {
      x: Math.max(0, Math.min(maxX, x)),
      y: Math.max(0, Math.min(maxY, y)),
    };
  });
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === "Escape") dismiss();
  }}
  onblur={dismiss}
/>

{#if item && rows}
  <section
    bind:this={card}
    bind:offsetWidth={cardWidth}
    bind:offsetHeight={cardHeight}
    aria-label="Diagnostics"
    data-testid="diagram-diagnostics"
    class="absolute z-20 w-[440px] max-w-full max-h-[min(100%,22rem)] overflow-auto border border-line bg-chrome pb-1 text-on-chrome shadow-lg"
    style:left="{position.x}px"
    style:top="{position.y}px"
    onmouseenter={stay}
    onmouseleave={leave}
    onfocusin={stay}
    onfocusout={leave}
  >
    <PanelHeader title="Diagnostics" inset="pane" bordered={false}>
      {#snippet meta()}<span class="truncate font-mono text-xs text-muted">
          {item.label}
        </span>{/snippet}
    </PanelHeader>
    <ul class="text-sm">
      {#each rows as diagnostic, i (i)}
        <DiagnosticRow {diagnostic} location={location(diagnostic)} wrap />
      {/each}
    </ul>
  </section>
{/if}
