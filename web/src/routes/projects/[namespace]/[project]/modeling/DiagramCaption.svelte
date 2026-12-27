<svelte:options namespace="svg" />

<script lang="ts">
  // The line under a connection's name: icons and words that say what it is
  // and what is wrong with it. On an opaque strip, clear of the grid.
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import Outline from "./primitives/Outline.svelte";
  import type { EdgeCaption } from "./scene";
  import { CAPTION, captionWidth, TAG } from "./tag";
  import { TONE_COLORS } from "./visuals";

  let {
    parts,
    x,
    y,
    beside,
    opacity,
  }: EdgeCaption & {
    /** Middle of the name. */
    x: number;
    y: number;
  } = $props();

  const PAD = 2;
  // 9px glyphs look centred in the strip with their baseline 8 below its top.
  const BASELINE = 8;

  let width = $derived(captionWidth(parts));
  let left = $derived(beside ? x + CAPTION.aside : x - width / 2);
  let top = $derived(y + CAPTION.top);
  let placed = $derived(
    parts.map((part, i) => {
      const from = left + captionWidth(parts.slice(0, i)) + (i && CAPTION.gap);
      const words = part.icon ? CAPTION.height + CAPTION.gap : 0;
      return {
        ...part,
        from,
        words: from + words,
        color: part.tone ? TONE_COLORS[part.tone] : "var(--muted)",
      };
    }),
  );
</script>

<g {opacity}>
  <Outline
    box={{
      x: left - PAD,
      y: top,
      width: width + PAD * 2,
      height: CAPTION.height,
    }}
    fill="var(--bg)"
  />
  {#each placed as part, i (i)}
    {#if part.icon}
      <Icon
        icon={builtin(part.icon)}
        x={part.from}
        y={top}
        width={CAPTION.height}
        height={CAPTION.height}
        style="color: {part.color}"
      />
    {/if}
    {#if part.text}
      <text
        x={part.words}
        y={top + BASELINE}
        font-size={TAG.font}
        font-family={part.mono ? "var(--font-mono)" : "var(--font-sans)"}
        fill={part.color}
        style="user-select: none"
      >
        {part.text}
      </text>
    {/if}
  {/each}
</g>
