<svelte:options namespace="svg" />

<script lang="ts">
  // A name on the canvas: a square box on `surface` with a hairline outline
  // that hugs its text. Ports and connections are both named with it, so that
  // they read as one family. The name is a model identifier: it is set in
  // mono and keeps the case it has in the model.
  import type { DrawnTag } from "rhizome";
  import Icon from "../../../../../components/Icon.svelte";
  import {
    ICON_STROKE_EMPHASIS,
    type ResolvedIcon,
  } from "../../../../../iconHelper";
  import Outline from "./primitives/Outline.svelte";
  import { EMPHASIS } from "./primitives/stroke";

  let {
    label,
    tag,
    stroke,
    fill = "var(--surface)",
    icon,
    interactive = false,
    focusFrame = false,
  }: {
    label: string;
    /** Where it goes. */
    tag: DrawnTag;
    stroke: string;
    fill?: string | undefined;
    /** Icon before the name, for something that is not as it should be. */
    icon?: ResolvedIcon | undefined;
    /** Take pointer events, so that a click on the name reaches what it names. */
    interactive?: boolean;
    /** Draw a frame around the tag, which the canvas shows on keyboard focus. */
    focusFrame?: boolean;
  } = $props();
</script>

{#if focusFrame}
  <Outline
    box={tag.rect}
    offset={2.5}
    stroke="var(--accent)"
    strokeWidth={EMPHASIS}
    class="diagram-focus-frame"
    style="pointer-events: none"
  />
{/if}
<Outline
  box={tag.rect}
  {fill}
  {stroke}
  style={interactive ? undefined : "pointer-events: none"}
/>
{#if icon && tag.icon}
  <Icon
    {icon}
    x={tag.icon.x}
    y={tag.icon.y}
    width={tag.icon.size}
    height={tag.icon.size}
    strokeWidth={ICON_STROKE_EMPHASIS}
    style="color: var(--warning); pointer-events: none"
  />
{/if}
<!-- The box is sized without measuring the text, so the letters must be as
     wide as the font says at every zoom. -->
<text
  x={tag.text.x}
  y={tag.text.y}
  text-anchor="middle"
  text-rendering="geometricPrecision"
  font-size={tag.font}
  font-family="var(--font-mono)"
  fill="var(--ink)"
  style={interactive
    ? "user-select: none"
    : "pointer-events: none; user-select: none"}
>
  {label}
</text>
