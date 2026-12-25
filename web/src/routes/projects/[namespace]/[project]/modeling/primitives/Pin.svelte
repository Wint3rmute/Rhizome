<svelte:options namespace="svg" />

<script lang="ts">
  // A small square marker centred on a point (port pins, connect handles):
  // its outline is centred on the square's edges, see stroke.ts.
  import { HAIRLINE, PIN_SIZE } from "./stroke";

  interface Props {
    /** The point the pin marks; defaults to the parent's origin. */
    cx?: number;
    cy?: number;
    size?: number;
    stroke?: string | undefined;
    strokeWidth?: number;
    fill?: string | undefined;
    style?: string | undefined;
    testid?: string | undefined;
  }

  let {
    cx = 0,
    cy = 0,
    size = PIN_SIZE,
    stroke,
    strokeWidth = HAIRLINE,
    fill,
    style,
    testid,
  }: Props = $props();
</script>

<!-- pinRect(cx, cy, size), inlined: ports render every frame. -->
<rect
  data-testid={testid}
  x={cx - size / 2}
  y={cy - size / 2}
  width={size}
  height={size}
  {fill}
  {stroke}
  stroke-width={strokeWidth}
  {style}
/>
