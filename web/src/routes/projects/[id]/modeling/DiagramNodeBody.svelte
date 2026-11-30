<script lang="ts">
  import { fontLoads } from "../../../../FontLoadState.svelte";
  // One diagram node's box: its border/fill, the selection outline, and the
  // icon+label block. This is the whole of what the interactive canvas and the
  // static/embed renderers have in common, so it lives here once — callers own
  // the surrounding positioned <g> (transform, event handlers) and any
  // interaction chrome around it (resize/port handles, reparent highlight).
  //
  // Icon and label placement comes from geometry.nodeLabelLayout, a pure
  // function, so the three text alignments can't drift between renderers.
  import Icon from "../../../../components/Icon.svelte";
  import type { ResolvedIcon } from "../../../../iconHelper";
  import {
    blendLabelLayout,
    nodeLabelLayout,
    type TextAlign,
  } from "./geometry";
  import { borderStyleToSvg, fontStyleToSvg } from "./visuals";

  let {
    label,
    width,
    height,
    textAlign = "center",
    labelTween,
    icon = null,
    color,
    border,
    font,
    selected = false,
  }: {
    label: string;
    width: number;
    height: number;
    textAlign?: TextAlign;
    /** Set only mid-transition when the alignment changes: the label slides
     * from the `from` layout to `textAlign`'s, `t` of the way there. */
    labelTween?: { from: TextAlign; t: number } | undefined;
    /** Resolved Lucide icon, or null to render the label alone. */
    icon?: ResolvedIcon | null;
    /** Model-level visuals; mapped to SVG presentation values by ./visuals. */
    color?: string | undefined;
    border?: string | undefined;
    font?: string | undefined;
    /** Draws the accent outline and the two nested selection frames. */
    selected?: boolean;
  } = $props();

  let borderSvg = $derived(borderStyleToSvg({ color, border }));
  let fontSvg = $derived(fontStyleToSvg(font));
  // CanvasNode: a model color is only ever the 1px outline and the icon; an
  // uncolored part has a line-strong outline and an ink icon. Selection is
  // the only accent on the canvas.
  let outlineStroke = $derived(
    selected ? "var(--accent)" : (borderSvg.stroke ?? "var(--line-strong)"),
  );
  let iconColor = $derived(borderSvg.stroke ?? "var(--ink)");

  // The rendered width of the label, measured from the DOM. Only the
  // top-center layout needs it (to center the icon+label row), and it is
  // undefined until the first measurement, in which case nodeLabelLayout
  // falls back to a glyph-count estimate.
  let labelEl: SVGTextElement | undefined = $state();
  let measuredLabelWidth: number | undefined = $state();
  // Rendered label height, only used to slide the label between alignments
  // during a transition (see blendLabelLayout).
  let measuredLabelHeight: number | undefined = $state();

  $effect(() => {
    // Re-measure once the web fonts are in (see FontLoadState).
    fontLoads.listen();
    void fontLoads.tick;
    // Re-measure when the text or its font changes; these are the only
    // inputs that change the rendered glyph advances.
    void label;
    void fontSvg.fontWeight;
    void fontSvg.fontStyle;
    void fontSvg.textDecoration;
    if (!labelEl) return;
    const measured = labelEl.getComputedTextLength();
    measuredLabelWidth = measured > 0 ? measured : undefined;
    const height = labelHeight(labelEl);
    measuredLabelHeight = height > 0 ? height : undefined;
  });

  // getBBox throws while the node is display:none; report 0 (unmeasured).
  function labelHeight(el: SVGTextElement): number {
    try {
      return el.getBBox().height;
    } catch {
      return 0;
    }
  }

  // Fallbacks before the label has been measured: the glyph-count width
  // estimate nodeLabelLayout uses, and a typical line height.
  const LABEL_GLYPH_WIDTH = 7.5;
  const LABEL_LINE_HEIGHT = 16;

  let layout = $derived.by(() => {
    const resting = nodeLabelLayout(
      textAlign,
      label,
      width,
      height,
      icon !== null,
      measuredLabelWidth,
    );
    if (!labelTween || labelTween.from === textAlign) return resting;
    const leaving = nodeLabelLayout(
      labelTween.from,
      label,
      width,
      height,
      icon !== null,
      measuredLabelWidth,
    );
    return blendLabelLayout(
      leaving,
      resting,
      {
        width: measuredLabelWidth ?? label.length * LABEL_GLYPH_WIDTH,
        height: measuredLabelHeight ?? LABEL_LINE_HEIGHT,
      },
      labelTween.t,
    );
  });
  let iconBox = $derived(layout.icon);
</script>

<g>
  <rect
    {width}
    {height}
    stroke={outlineStroke}
    stroke-width="1"
    stroke-dasharray={borderSvg.dasharray}
    fill="var(--bg)"
  />

  {#if selected}
    <!-- Selection: two nested 1px frames around the accent outline, at 4px
         (line-strong) and 9px (accent-tint), as in the CanvasNode preview. -->
    {#each [{ gap: 4.5, stroke: "var(--line-strong)" }, { gap: 9.5, stroke: "var(--accent-tint)" }] as frame (frame.gap)}
      <rect
        data-testid="diagram-selection-frame"
        x={-frame.gap}
        y={-frame.gap}
        width={width + frame.gap * 2}
        height={height + frame.gap * 2}
        fill="none"
        stroke={frame.stroke}
        stroke-width="1"
        style="pointer-events: none"
      />
    {/each}
  {/if}

  {#if icon && iconBox}
    <Icon
      {icon}
      x={iconBox.x}
      y={iconBox.y}
      width={iconBox.size}
      height={iconBox.size}
      strokeWidth={1.5}
      style="color: {iconColor}"
    />
  {/if}

  <text
    bind:this={labelEl}
    x={layout.text.x}
    y={layout.text.y}
    fill="var(--ink)"
    font-family="var(--font-mono)"
    font-size="13"
    text-anchor={layout.text.anchor}
    dominant-baseline={layout.text.baseline}
    font-weight={fontSvg.fontWeight}
    font-style={fontSvg.fontStyle}
    text-decoration={fontSvg.textDecoration}
    style="pointer-events: none; user-select: none"
  >
    {label}
  </text>
</g>
