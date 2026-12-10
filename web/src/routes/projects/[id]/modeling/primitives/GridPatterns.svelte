<svelte:options namespace="svg" />

<script lang="ts">
  // The diagram's background grid as a chain of SVG <pattern>s (see
  // ../grid.ts), shared by every canvas that draws it so they render it
  // identically. Goes inside the host <svg>'s <defs>; the host fills a rect
  // with the coarsest pattern's id. Tiles are placed by `centredTile`
  // (stroke.ts), so no line or crosshair touches a tile's clipped edge.
  import type { GridPatternDescriptor } from "../grid";
  import Crosshair from "./Crosshair.svelte";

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
  is clipped by the tile's edge (rule 2 in stroke.ts).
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
    {#if pattern.crosshairArm !== undefined}
      <Crosshair
        class="grid-plus"
        cx={pattern.linePosition}
        cy={pattern.linePosition}
        arm={pattern.crosshairArm}
        stroke="var(--line-strong)"
        strokeWidth={pattern.strokeWidth}
      />
    {/if}
  </pattern>
{/each}
