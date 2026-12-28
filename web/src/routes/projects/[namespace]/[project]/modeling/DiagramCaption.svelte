<svelte:options namespace="svg" />

<script lang="ts">
  // The line under a connection's name: icons and words that say what it is
  // and what is wrong with it. On an opaque strip, clear of the grid.
  import type { DrawnCaption } from "rhizome";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import Outline from "./primitives/Outline.svelte";
  import type { EdgeCaption } from "./scene";
  import { TONE_COLORS } from "./visuals";

  let {
    parts,
    opacity,
    place,
  }: Pick<EdgeCaption, "parts" | "opacity"> & {
    /** Where it goes. */
    place: DrawnCaption;
  } = $props();
</script>

<g {opacity}>
  <Outline box={place.strip} fill="var(--bg)" />
  {#each parts as part, i (i)}
    {const { icon, words } = $derived(place.parts[i] ?? {})}
    {const color = $derived(
      part.tone ? TONE_COLORS[part.tone] : "var(--muted)",
    )}
    {#if part.icon && icon}
      <Icon
        icon={builtin(part.icon)}
        x={icon.x}
        y={icon.y}
        width={icon.size}
        height={icon.size}
        style="color: {color}"
      />
    {/if}
    {#if part.text && words}
      <text
        x={words.x}
        y={words.y}
        text-rendering="geometricPrecision"
        font-size={place.font}
        font-family={part.mono ? "var(--font-mono)" : "var(--font-sans)"}
        fill={color}
        style="user-select: none"
      >
        {part.text}
      </text>
    {/if}
  {/each}
</g>
