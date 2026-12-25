<svelte:options namespace="svg" />

<script module lang="ts">
  import { TAG, TAG_ICON, tagWidth } from "./tag";

  const { font, padding, height } = TAG;
  // 9px glyphs look centred in the box with their baseline 10 below its top.
  const BASELINE = 10;
</script>

<script lang="ts">
  // A name on the canvas: a square box on `surface` with a hairline outline
  // that hugs its text. Ports and connections are both named with it, so that
  // they read as one family. The name is a model identifier: it is set in
  // mono and keeps the case it has in the model.
  import { fontLoads } from "../../../../../FontLoadState.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import {
    ICON_STROKE_EMPHASIS,
    type ResolvedIcon,
  } from "../../../../../iconHelper";
  import type { ConnectionSide } from "./geometry";
  import Outline from "./primitives/Outline.svelte";
  import { EMPHASIS } from "./primitives/stroke";

  let {
    label,
    x = 0,
    y = 0,
    side,
    stroke,
    fill = "var(--surface)",
    icon,
    interactive = false,
    focusFrame = false,
  }: {
    label: string;
    /** The point the tag is centred on, or hangs from when it has a `side`. */
    x?: number;
    y?: number;
    /** The side of a component that the point is on. The tag hangs inwards. */
    side?: ConnectionSide | undefined;
    stroke: string;
    fill?: string | undefined;
    /** Icon before the name, for something that is not as it should be. */
    icon?: ResolvedIcon | undefined;
    /** Take pointer events, so that a click on the name reaches what it names. */
    interactive?: boolean;
    /** Draw a frame around the tag, which the canvas shows on keyboard focus. */
    focusFrame?: boolean;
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

  let iconW = $derived(icon ? TAG_ICON.size + TAG_ICON.gap : 0);
  let box = $derived.by(() => {
    // The estimate holds until the text is measured (first frame).
    const width =
      iconW +
      (measured === undefined ? tagWidth(label) : measured + 2 * padding);
    return {
      x: side === "left" ? x : side === "right" ? x - width : x - width / 2,
      y: side === "top" ? y : side === "bottom" ? y - height : y - height / 2,
      width,
      height,
    };
  });
</script>

{#if focusFrame}
  <Outline
    {box}
    offset={2.5}
    stroke="var(--accent)"
    strokeWidth={EMPHASIS}
    class="diagram-focus-frame"
    style="pointer-events: none"
  />
{/if}
<Outline
  {box}
  {fill}
  {stroke}
  style={interactive ? undefined : "pointer-events: none"}
/>
{#if icon}
  <Icon
    {icon}
    x={box.x + padding}
    y={box.y + (height - TAG_ICON.size) / 2}
    width={TAG_ICON.size}
    height={TAG_ICON.size}
    strokeWidth={ICON_STROKE_EMPHASIS}
    style="color: var(--warning); pointer-events: none"
  />
{/if}
<!-- Anchored where the tag is, so that the glyphs stay put when the measured
     width replaces the estimate. -->
<text
  bind:this={textEl}
  x={side === "left"
    ? x + padding + iconW
    : side === "right"
      ? x - padding
      : x + iconW / 2}
  y={box.y + BASELINE}
  text-anchor={side === "left" ? "start" : side === "right" ? "end" : "middle"}
  font-size={font}
  font-family="var(--font-mono)"
  fill="var(--ink)"
  style={interactive
    ? "user-select: none"
    : "pointer-events: none; user-select: none"}
>
  {label}
</text>
