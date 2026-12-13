<svelte:options namespace="svg" />

<script lang="ts">
  // A box's outline, or a frame a fixed distance outside it: the stroke is
  // centred on the box's edges (or on the frame's line), see stroke.ts.
  // Props are spelled out rather than spread: the canvas draws many of
  // these every transition frame, and a spread costs far more per render.
  import { HAIRLINE, type Box } from "./stroke";

  interface Props {
    /** The box being outlined, in the parent's coordinates. */
    box: Box;
    /** Distance of the stroke's centre line outside the box (negative: inside). */
    offset?: number;
    stroke?: string | undefined;
    strokeWidth?: number;
    strokeOpacity?: number | undefined;
    dasharray?: string | undefined;
    fill?: string;
    fillOpacity?: number | string | undefined;
    rx?: number | undefined;
    class?: string | undefined;
    style?: string | undefined;
    testid?: string | undefined;
  }

  let {
    box,
    offset = 0,
    stroke,
    strokeWidth = HAIRLINE,
    strokeOpacity,
    dasharray,
    fill = "none",
    fillOpacity,
    rx,
    class: className,
    style,
    testid,
  }: Props = $props();
</script>

<!-- outlineRect(box, offset), inlined: this runs for every node every frame. -->
<rect
  data-testid={testid}
  class={className}
  x={box.x - offset}
  y={box.y - offset}
  width={box.width + 2 * offset}
  height={box.height + 2 * offset}
  {rx}
  {fill}
  fill-opacity={fillOpacity}
  {stroke}
  stroke-width={strokeWidth}
  stroke-opacity={strokeOpacity}
  stroke-dasharray={dasharray}
  {style}
/>
