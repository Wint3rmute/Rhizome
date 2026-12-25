<svelte:options namespace="svg" />

<script lang="ts">
  // One drawn connection: its line (dashed, solid once selected), its
  // arrowheads and its name. This is what the diagram canvas and the
  // connection breakdown have in common, so it lives here once. Callers own
  // the surrounding <g>: event handlers, opacity, and the stroke width, which
  // the canvas animates there and the line inherits.
  import DiagramConnectionLabel from "./DiagramConnectionLabel.svelte";
  import type { ResolvedIcon } from "../../../../../iconHelper";

  let {
    label,
    path,
    heads,
    x,
    y,
    color,
    selected = false,
    interactive = false,
    status,
    statusColor,
    labelFill,
  }: {
    label: string;
    /** SVG path of the line. */
    path: string;
    /** The arrowheads, as `points` (see arrowheadPoints). */
    heads: readonly string[];
    /** Centre of the name. */
    x: number;
    y: number;
    /** Colour of the line, the arrowheads and the name's frame. */
    color: string;
    selected?: boolean | undefined;
    /** Let clicks on the line and the name select the connection. */
    interactive?: boolean;
    /** Forwarded to the name (see DiagramConnectionLabel). */
    status?: ResolvedIcon | undefined;
    statusColor?: string | undefined;
    labelFill?: string | undefined;
  } = $props();
</script>

{#if interactive}
  <path d={path} stroke="transparent" stroke-width="14" fill="none" />
{/if}
<path
  class="diagram-edge-line"
  d={path}
  stroke={color}
  stroke-dasharray={selected ? undefined : "4 4"}
  fill="none"
  style={interactive ? undefined : "pointer-events: none"}
/>
{#each heads as points, i (i)}
  <polygon
    class="diagram-edge-head"
    {points}
    fill={color}
    style="pointer-events: none"
  />
{/each}
<DiagramConnectionLabel
  {label}
  {selected}
  {color}
  {interactive}
  {status}
  {statusColor}
  fill={labelFill}
  {x}
  {y}
/>
