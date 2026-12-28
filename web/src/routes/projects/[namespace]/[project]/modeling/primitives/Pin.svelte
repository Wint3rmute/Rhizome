<svelte:options namespace="svg" />

<script lang="ts">
  // A small square marker centred on a point (port pins, connect handles):
  // its outline is centred on the square's edges, see stroke.ts.
  import { HAIRLINE, PIN_SIZE } from "./stroke";

  interface Props {
    /** The point the pin marks; defaults to the parent's origin. */
    cx?: number;
    cy?: number;
    stroke?: string | undefined;
    strokeWidth?: number;
    fill?: string | undefined;
    style?: string | undefined;
    testid?: string | undefined;
  }

  let {
    cx = 0,
    cy = 0,
    stroke,
    strokeWidth = HAIRLINE,
    fill,
    style,
    testid,
  }: Props = $props();
</script>

<rect
  data-testid={testid}
  x={cx - PIN_SIZE / 2}
  y={cy - PIN_SIZE / 2}
  width={PIN_SIZE}
  height={PIN_SIZE}
  {fill}
  {stroke}
  stroke-width={strokeWidth}
  {style}
/>
