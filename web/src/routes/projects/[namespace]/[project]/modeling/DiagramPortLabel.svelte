<script lang="ts">
  import { fontLoads } from "../../../../../FontLoadState.svelte";
  import Outline from "./primitives/Outline.svelte";
  // Tight rectangular tag behind a port label. Measures its own text so the
  // box hugs the glyphs instead of using a per-character estimate, and uses
  // the same square hairline language as DiagramNodeBody so it reads as part
  // of the node rather than a floating pill.
  import type { ConnectionSide } from "./geometry";
  import { colorToSvgStroke } from "./visuals";

  let {
    label,
    side,
    color,
  }: {
    label: string;
    side: ConnectionSide;
    /** Component model color — the tag's outline follows it. */
    color?: string | undefined;
  } = $props();

  let textEl: SVGTextElement | undefined = $state();
  let measured: number | undefined = $state();

  $effect(() => {
    // Re-measure once the web fonts are in (see FontLoadState).
    fontLoads.listen();
    void fontLoads.tick;
    void label;
    if (!textEl) return;
    try {
      const w = textEl.getComputedTextLength();
      measured = w > 0 ? w : undefined;
    } catch {
      measured = undefined;
    }
  });

  let tx = $derived(side === "left" ? 4 : side === "right" ? -4 : 0);
  let ty = $derived(side === "top" ? 10 : side === "bottom" ? -3 : 3.5);
  let anchor = $derived(
    side === "left" ? "start" : side === "right" ? "end" : "middle",
  );

  // Fallback estimate until measurement lands (first frame).
  let textW = $derived(measured ?? label.length * 5.2);
  const padX = 4;
  const boxH = 13;
  // Baseline-relative: ~10px above baseline, ~3px below for 9px font.
  let boxY = $derived(ty - 10);
  let boxX = $derived(
    side === "left"
      ? tx - padX
      : side === "right"
        ? tx - textW - padX
        : tx - textW / 2 - padX,
  );
  let boxW = $derived(textW + padX * 2);
  // CanvasNode: square, on `surface`, outlined in the component's model
  // color (line-strong when uncolored), the port name in ink mono in its own
  // case — it is a model identifier.
  let stroke = $derived(colorToSvgStroke(color) ?? "var(--line-strong)");
</script>

<Outline
  box={{ x: boxX, y: boxY, width: boxW, height: boxH }}
  fill="var(--surface)"
  {stroke}
  style="pointer-events: none"
/>
<text
  bind:this={textEl}
  x={tx}
  y={ty}
  text-anchor={anchor}
  font-size="9"
  font-family="var(--font-mono)"
  fill="var(--ink)"
  style="pointer-events: none; user-select: none"
>
  {label}
</text>
