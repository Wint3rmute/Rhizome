<script lang="ts">
  import { fontLoads } from "../../../../FontLoadState.svelte";
  // Centered pill behind a connection label, matching the port-label language:
  // solid fill (primary when selected, base-content otherwise) with
  // background-colored text on top, so the name stays readable over
  // busy canvas geometry. Measures its own text so the box hugs the glyphs.
  let {
    label,
    selected = false,
    x,
    y,
  }: {
    label: string;
    selected?: boolean;
    /** Midpoint anchor (text baseline position, before the pill offset). */
    x: number;
    y: number;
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

  // Same metrics as DiagramPortLabel (9px mono, 4px side padding, 13px box)
  // so both kinds of tag read as one family. Fallback estimate until
  // measurement lands (first frame).
  let textW = $derived(measured ?? label.length * 5.2);
  const padX = 4;
  const boxH = 13;
  // Baseline-relative: ~10px above baseline, ~3px below for 9px font. The
  // anchor sits 6 above the line, so the box's bottom edge floats 3 units
  // clear of the arrow instead of sitting on it.
  let boxY = $derived(y - 10);
  let boxX = $derived(x - textW / 2 - padX);
  let boxW = $derived(textW + padX * 2);
  // CanvasNode: a square mono label on `surface` with a hairline border,
  // outlined in accent while its connection is selected. The name keeps the
  // case it has in the model, like port and component names.
  let stroke = $derived(selected ? "var(--accent)" : "var(--line-strong)");
</script>

<rect
  x={boxX}
  y={boxY}
  width={boxW}
  height={boxH}
  fill="var(--surface)"
  {stroke}
  stroke-width="1"
  style="pointer-events: none"
/>
<text
  bind:this={textEl}
  {x}
  {y}
  text-anchor="middle"
  font-size="9"
  font-family="var(--font-mono)"
  fill="var(--ink)"
  style="pointer-events: none; user-select: none"
>
  {label}
</text>
