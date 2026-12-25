<script lang="ts">
  import { fontLoads } from "../../../../../FontLoadState.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import {
    ICON_STROKE_EMPHASIS,
    type ResolvedIcon,
  } from "../../../../../iconHelper";
  import { STATUS_ICON } from "./geometry";
  import Outline from "./primitives/Outline.svelte";
  // Centered pill behind a connection label, matching the port-label language:
  // solid fill (primary when selected, base-content otherwise) with
  // background-colored text on top, so the name stays readable over
  // busy canvas geometry. Measures its own text so the box hugs the glyphs.
  // When `interactive`, the pill takes pointer events, so a click on the
  // label reaches the edge's handlers like a click on its line does.
  let {
    label,
    selected = false,
    color,
    interactive = false,
    status,
    statusColor,
    fill = "var(--surface)",
    x,
    y,
  }: {
    label: string;
    selected?: boolean;
    /** Colour of the connection's line, which the frame shares. */
    color: string;
    /** Let clicks on the label select its connection. */
    interactive?: boolean;
    /** Icon before the name, for a connection in a state worth marking. */
    status?: ResolvedIcon | undefined;
    /** Colour of that icon; the line's when unset. */
    statusColor?: string | undefined;
    fill?: string | undefined;
    /** Centre of the pill: the midpoint of the connection. */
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
  // The box is centred vertically on the anchor; the text baseline sits
  // ~3.5px below the centre so 9px glyphs look centred in the box.
  let boxY = $derived(y - boxH / 2);
  let baselineY = $derived(y + 3.5);
  let statusW = $derived(status ? STATUS_ICON.size + STATUS_ICON.gap : 0);
  let boxX = $derived(x - (textW + statusW) / 2 - padX);
  let boxW = $derived(textW + statusW + padX * 2);
  // CanvasNode: a square mono label on `surface` with a hairline border in the
  // colour of its connection. The name keeps the case it has in the model, like
  // port and component names.
</script>

<g
  data-testid="diagram-connection-label"
  class={[selected && "diagram-label--highlighted"]}
>
  <Outline
    box={{ x: boxX, y: boxY, width: boxW, height: boxH }}
    {fill}
    stroke={color}
    style={interactive ? undefined : "pointer-events: none"}
  />
  {#if status}
    <Icon
      icon={status}
      x={boxX + padX}
      y={y - STATUS_ICON.size / 2}
      width={STATUS_ICON.size}
      height={STATUS_ICON.size}
      strokeWidth={ICON_STROKE_EMPHASIS}
      style="color: {statusColor ?? color}; pointer-events: none"
    />
  {/if}
  <text
    bind:this={textEl}
    x={x + statusW / 2}
    y={baselineY}
    text-anchor="middle"
    font-size="9"
    font-family="var(--font-mono)"
    fill="var(--ink)"
    style={interactive
      ? "user-select: none"
      : "pointer-events: none; user-select: none"}
  >
    {label}
  </text>
</g>
