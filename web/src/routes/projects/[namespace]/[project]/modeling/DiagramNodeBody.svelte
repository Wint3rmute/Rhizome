<script lang="ts">
  import { fade } from "svelte/transition";
  import {
    selectionMark,
    SELECTION_FRAME_OPACITY,
  } from "./selectionTransition";
  import { fontLoads } from "../../../../../FontLoadState.svelte";
  import Outline from "./primitives/Outline.svelte";
  // One diagram node's box: its border/fill, the selection outline, and the
  // icon+label block. This is the whole of what the interactive canvas and the
  // static/embed renderers have in common, so it lives here once — callers own
  // the surrounding positioned <g> (transform, event handlers) and any
  // interaction chrome around it (resize/port handles, reparent highlight).
  //
  // Icon and label placement comes from geometry.nodeLabelLayout, a pure
  // function, so the three text alignments can't drift between renderers.
  import Icon from "../../../../../components/Icon.svelte";
  import {
    ICON_STROKE_FINE,
    type ResolvedIcon,
  } from "../../../../../iconHelper";
  import {
    blendNodeIcon,
    labelHangingY,
    labelLeftX,
    DEFAULT_FONT_SIZE,
    nodeFontSizePx,
    nodeLabelLayout,
    type FontSize,
    type TextAlign,
  } from "./geometry";
  import { borderStyleToSvg, fontStyleToSvg } from "./visuals";
  import { slabOffset } from "./cinematic";
  import {
    TRANSLUCENT_NODE_OPACITY,
    TRANSLUCENT_TRANSITION_MS,
  } from "./translucentNodes";
  import { prefersReducedMotion } from "./blend";
  import type { LabelTween } from "./scene";
  import { getTransitionMs } from "../../../../../TransitionState.svelte";

  let {
    label,
    width,
    height,
    textAlign = "center",
    fontSize = undefined,
    labelTween,
    icon = null,
    color,
    border,
    font,
    selected = false,
    /** Solid offset slab behind the body (fake extrusion). Pure geometry
     * so it renders identically across browsers. 0 disables it. */
    slabDepth = 0,
    /** Slab translucency. */
    slabOpacity = 1,
    /** Z spin (deg) the canvas is under: the slab offset counter-rotates
     * by it so the extrusion always hangs straight down on screen. */
    slabSpinDeg = 0,
    /** Half-transparent body fill while a move/resize gesture transforms
     * this node (the 200ms transition fades both ways). Border, icon,
     * label, selection frames and handles stay solid; the tween-driven
     * opacity on the outer group is untouched. */
    translucent = false,
  }: {
    label: string;
    width: number;
    height: number;
    textAlign?: TextAlign;
    /** Per-view label size; undefined draws the default ("medium"). */
    fontSize?: FontSize | undefined;
    /** Set only mid-transition when the alignment changes: the label slides
     * from the `from` layout to `textAlign`'s, `t` of the way there. */
    labelTween?: LabelTween | undefined;
    /** Resolved Lucide icon, or null to render the label alone. */
    icon?: ResolvedIcon | null;
    /** Model-level visuals; mapped to SVG presentation values by ./visuals. */
    color?: string | undefined;
    border?: string | undefined;
    font?: string | undefined;
    /** Draws the accent outline and the two nested selection frames. */
    selected?: boolean;
    /** Solid offset slab behind the body (fake extrusion). Pure geometry
     * so it renders identically across browsers. 0 disables it. */
    slabDepth?: number | undefined;
    /** Slab translucency. */
    slabOpacity?: number | undefined;
    /** Z spin (deg) the canvas is under: the slab offset counter-rotates
     * by it so the extrusion always hangs straight down on screen. */
    slabSpinDeg?: number | undefined;
    /** Half-transparent body fill while a move/resize gesture transforms this node. */
    translucent?: boolean;
  } = $props();

  // Slab fade and travel share the Settings view-transition time (0 under
  // reduced motion, like the camera tween) so the extrusion stays
  // synchronized with the tilt.
  let cinematicMs = $derived(prefersReducedMotion() ? 0 : getTransitionMs());

  // The drag-ghost fade shares the same courtesy: instant under reduced
  // motion, 200ms each way otherwise.
  let translucentMs = $derived(
    prefersReducedMotion() ? 0 : TRANSLUCENT_TRANSITION_MS,
  );

  // Slab offset in flat diagram space, counter-rotated by the Z spin so
  // the tilt lands it straight down on screen at any spin (see
  // `slabOffset` in ./cinematic).
  let slab = $derived(slabOffset(slabDepth, slabSpinDeg));

  let borderSvg = $derived(borderStyleToSvg({ color, border }));
  let fontSvg = $derived(fontStyleToSvg(font));
  // Mid-transition the label grows/shrinks from the size it is leaving.
  let fontPx = $derived(
    labelTween
      ? nodeFontSizePx(labelTween.fromFontSize) +
          (nodeFontSizePx(fontSize) - nodeFontSizePx(labelTween.fromFontSize)) *
            labelTween.t
      : nodeFontSizePx(fontSize),
  );
  // CanvasNode: a model color is only ever the 1px outline and the icon; an
  // uncolored part has a line-strong outline and an ink icon. Selection
  // never recolours the part: the nested frames (and the editor's handles)
  // mark it, so the configured color stays readable while it is selected.
  let outlineStroke = $derived(borderSvg.stroke ?? "var(--line-strong)");

  // The selection frames scale and fade in and out (./selectionTransition);
  // the outer frame trails the inner one slightly. Local transitions, so a
  // diagram that opens with a selection draws its frames at rest.
  let iconColor = $derived(borderSvg.stroke ?? "var(--ink)");

  // The rendered width of the label, measured from the DOM. Only the
  // top-center layout needs it (to center the icon+label row), and it is
  // undefined until the first measurement, in which case nodeLabelLayout
  // falls back to a glyph-count estimate.
  let labelEl: SVGTextElement | undefined = $state();
  let measuredLabelWidth: number | undefined = $state();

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
    void fontPx;
    if (!labelEl) return;
    const measured = labelEl.getComputedTextLength();
    measuredLabelWidth = measured > 0 ? measured : undefined;
  });

  let resting = $derived(
    nodeLabelLayout(
      textAlign,
      label,
      width,
      height,
      icon !== null,
      measuredLabelWidth,
      fontSize,
    ),
  );
  // The layout the label is leaving, only while a transition changes its
  // alignment or size.
  let leaving = $derived(
    !labelTween ||
      (labelTween.from === textAlign &&
        (labelTween.fromFontSize ?? DEFAULT_FONT_SIZE) ===
          (fontSize ?? DEFAULT_FONT_SIZE))
      ? null
      : nodeLabelLayout(
          labelTween.from,
          label,
          width,
          height,
          icon !== null,
          measuredLabelWidth,
          labelTween.fromFontSize,
        ),
  );
  let iconBox = $derived(
    leaving === null || !labelTween
      ? resting.icon
      : blendNodeIcon(leaving, resting, labelTween.t),
  );

  // Mid-transition the label is drawn at its target placement and slid by a
  // translate from where the leaving layout drew it. Every label is drawn
  // with the "hanging" baseline (see labelHangingY), so the start point is
  // plain arithmetic, computed with the frame itself: the first frame starts
  // exactly where the previous view drew the label.
  let slide = $derived.by(() => {
    if (leaving === null) return undefined;
    const labelWidth = measuredLabelWidth ?? label.length * 0.6 * fontPx;
    return {
      dx:
        labelLeftX(leaving.text, labelWidth) -
        labelLeftX(resting.text, labelWidth),
      dy:
        labelHangingY(leaving.text, fontPx) -
        labelHangingY(resting.text, fontPx),
    };
  });

  // Mid-transition only the translate moves; t = 1 lands on no translate.
  let textTransform = $derived(
    leaving !== null && slide !== undefined && labelTween
      ? `translate(${String(slide.dx * (1 - labelTween.t))} ${String(slide.dy * (1 - labelTween.t))})`
      : undefined,
  );
</script>

<g data-testid="diagram-node-body">
  {#if slabDepth > 0}
    <!-- Extruded side, positioned with CSS translate (not x/y attributes)
         so depth/spin drags glide on the canvas-tilt transition. Offset is
         computed in flat diagram space so the tilt lands it straight down
         on screen. -->
    <rect
      data-testid="diagram-node-slab"
      {width}
      {height}
      opacity={slabOpacity}
      style="fill: var(--cinematic-slab); pointer-events: none; transform: translate({slab.x}px, {slab.y}px); transition: transform {cinematicMs}ms ease"
      transition:fade={{ duration: cinematicMs }}
    />
  {/if}
  <Outline
    testid="diagram-node-box"
    box={{ x: 0, y: 0, width, height }}
    stroke={outlineStroke}
    dasharray={borderSvg.dasharray}
    fill="var(--bg)"
    fillOpacity={translucent ? TRANSLUCENT_NODE_OPACITY : undefined}
    style="transition: fill-opacity {translucentMs}ms ease"
  />

  {#if selected}
    <!-- Selection: two nested hairline frames around the outline, 4px
         (line-strong) and 9px (accent-tint) clear of it, as in the
         CanvasNode preview. The inner frame is drawn at
         SELECTION_FRAME_OPACITY so it reads as a selection mark, not a
         second copy of the part's outline. Each frame's group carries the
         transition (a directive cannot pass into a component) and the
         stroke its outline inherits. Written out, not an {#each}: a
         transition on an each item would not play when this {#if} toggles. -->
    <g
      data-testid="diagram-selection-frame"
      class="selection-frame"
      stroke="var(--line-strong)"
      stroke-opacity={SELECTION_FRAME_OPACITY}
      transition:selectionMark
    >
      <Outline box={{ x: 0, y: 0, width, height }} offset={4.5} />
    </g>
    <g
      data-testid="diagram-selection-frame"
      class="selection-frame"
      stroke="var(--accent-tint)"
      transition:selectionMark={{ delay: 40 }}
    >
      <Outline box={{ x: 0, y: 0, width, height }} offset={9.5} />
    </g>
  {/if}

  {#if icon && iconBox}
    <Icon
      {icon}
      x={iconBox.x}
      y={iconBox.y}
      width={iconBox.size}
      height={iconBox.size}
      strokeWidth={ICON_STROKE_FINE}
      style="color: {iconColor}"
    />
  {/if}

  <text
    bind:this={labelEl}
    x={resting.text.x}
    y={labelHangingY(resting.text, fontPx)}
    transform={textTransform}
    fill="var(--ink)"
    font-family="var(--font-mono)"
    font-size={fontPx}
    text-anchor={resting.text.anchor}
    dominant-baseline="hanging"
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
