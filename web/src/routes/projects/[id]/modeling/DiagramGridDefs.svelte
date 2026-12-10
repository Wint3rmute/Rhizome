<svelte:options namespace="svg" />

<script lang="ts">
  // The diagram's background grid as a chain of SVG <pattern>s (see grid.ts),
  // shared by every canvas that draws it so they render it identically. Goes
  // inside the host <svg>'s <defs>; the host fills a rect with the coarsest
  // pattern's id.
  import type { GridPatternDescriptor } from "./grid";

  interface Props {
    patterns: readonly GridPatternDescriptor[];
  }

  let { patterns }: Props = $props();
</script>

<!--
  patternUnits="userSpaceOnUse" ties each tile to the coordinate system of
  whatever references it (the canvas for the coarsest level, the next-coarser
  tile for the others), so the grid pans and zooms for free with the SVG's
  viewBox. Each tile draws its lines through its middle and is shifted back
  by `offset`, so the lines land exactly on world coordinates and no stroke
  is clipped by the tile's edge (grid.ts explains why that matters).
-->
{#each patterns as pattern (pattern.id)}
  <pattern
    id={pattern.id}
    x={pattern.offset}
    y={pattern.offset}
    width={pattern.size}
    height={pattern.size}
    patternUnits="userSpaceOnUse"
  >
    {#if pattern.fill}
      <!-- Tile filled with the next-finest level. -->
      <rect
        width={pattern.size}
        height={pattern.size}
        fill="url(#{pattern.fill})"
      />
    {/if}
    <line
      x1={pattern.linePosition}
      y1="0"
      x2={pattern.linePosition}
      y2={pattern.size}
      stroke={pattern.stroke ?? "var(--color-base-content)"}
      stroke-opacity={pattern.strokeOpacity}
      stroke-width={pattern.strokeWidth}
    />
    <line
      x1="0"
      y1={pattern.linePosition}
      x2={pattern.size}
      y2={pattern.linePosition}
      stroke={pattern.stroke ?? "var(--color-base-content)"}
      stroke-opacity={pattern.strokeOpacity}
      stroke-width={pattern.strokeWidth}
    />
    {#if pattern.plusMarks}
      <path
        class="grid-plus"
        d={pattern.plusMarks}
        fill="none"
        stroke="var(--line-strong)"
        stroke-width={pattern.plusStrokeWidth}
      />
    {/if}
  </pattern>
{/each}
