<script lang="ts">
  import { cubicOut } from "svelte/easing";
  import type { TransitionConfig } from "svelte/transition";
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
  // uncolored part has a line-strong outline and an ink icon. Selection
  // never recolours the part: the nested frames (and the editor's handles)
  // mark it, so the configured color stays readable while it is selected.
  let outlineStroke = $derived(borderSvg.stroke ?? "var(--line-strong)");

  // The selection frames scale in from just inside their final size while
  // fading in, and reverse on deselect; the outer frame trails the inner
  // one slightly. Local transitions, so a diagram that opens with a
  // selection draws its frames at rest. Still under reduced motion.
  const FRAME_MS = 160;
  function frameIn(
    _node: Element,
    { delay = 0 }: { delay?: number },
  ): TransitionConfig {
    const still =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    return {
      delay: still ? 0 : delay,
      duration: still ? 0 : FRAME_MS,
      easing: cubicOut,
      css: (t) =>
        `opacity: ${String(t)}; transform: scale(${String(0.94 + 0.06 * t)});`,
    };
  }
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
    <!-- Selection: two nested 1px frames around the outline, at 4px
         (line-strong) and 9px (accent-tint), as in the CanvasNode preview.
         Written out, not an {#each}: a transition on an each item would not
         play when this {#if} toggles. -->
    <rect
      data-testid="diagram-selection-frame"
      class="selection-frame"
      x={-4.5}
      y={-4.5}
      width={width + 9}
      height={height + 9}
      fill="none"
      stroke="var(--line-strong)"
      stroke-width="1"
      transition:frameIn={{}}
    />
    <rect
      data-testid="diagram-selection-frame"
      class="selection-frame"
      x={-9.5}
      y={-9.5}
      width={width + 19}
      height={height + 19}
      fill="none"
      stroke="var(--accent-tint)"
      stroke-width="1"
      transition:frameIn={{ delay: 40 }}
    />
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

<style>
  /* Scale each frame about its own centre, not the SVG origin. */
  .selection-frame {
    pointer-events: none;
    transform-box: fill-box;
    transform-origin: center;
  }
</style>
