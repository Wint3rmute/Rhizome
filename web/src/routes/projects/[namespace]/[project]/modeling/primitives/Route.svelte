<svelte:options namespace="svg" />

<script lang="ts">
  // A line through points, with its right-angled corners rounded and, if
  // asked for, an open arrow tip at its end (see stroke.ts). The stroke is
  // centred on the points.
  import { type Point, roundedPath } from "../geometry";
  import { HAIRLINE } from "./stroke";

  interface Props {
    points: readonly Point[];
    /** Radius of the corners. */
    radius?: number;
    /** End in an open tip that points down. */
    tip?: boolean;
    stroke?: string | undefined;
    strokeWidth?: number;
    dasharray?: string | undefined;
    opacity?: number | undefined;
    style?: string | undefined;
    testid?: string | undefined;
  }

  let {
    points,
    radius = 10,
    tip = false,
    stroke,
    strokeWidth = HAIRLINE,
    dasharray,
    opacity,
    style,
    testid,
  }: Props = $props();

  const TIP = { side: 4, height: 5 };
  let end = $derived(tip ? points.at(-1) : undefined);
</script>

<g
  data-testid={testid}
  {stroke}
  stroke-width={strokeWidth}
  fill="none"
  {opacity}
  {style}
>
  <path d={roundedPath(points, radius)} stroke-dasharray={dasharray} />
  {#if end}
    <!-- A path of its own, so that the dashes don't break it up. -->
    <path
      d="M {end.x - TIP.side},{end.y - TIP.height} L {end.x},{end.y} L {end.x +
        TIP.side},{end.y - TIP.height}"
    />
  {/if}
</g>
