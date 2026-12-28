<svelte:options namespace="svg" />

<script lang="ts">
  // A line, and if it has one the open arrow tip at its end (see stroke.ts).
  // The stroke is centred on the path.
  import { HAIRLINE } from "./stroke";

  interface Props {
    /** SVG path of the line. */
    path: string;
    /** SVG path of the tip. */
    tip?: string | undefined;
    stroke?: string | undefined;
    strokeWidth?: number;
    dasharray?: string | undefined;
    opacity?: number | undefined;
    style?: string | undefined;
    testid?: string | undefined;
  }

  let {
    path,
    tip,
    stroke,
    strokeWidth = HAIRLINE,
    dasharray,
    opacity,
    style,
    testid,
  }: Props = $props();
</script>

<g
  data-testid={testid}
  {stroke}
  stroke-width={strokeWidth}
  fill="none"
  {opacity}
  {style}
>
  <path d={path} stroke-dasharray={dasharray} />
  {#if tip}
    <!-- A path of its own, so that the dashes don't break it up. -->
    <path d={tip} />
  {/if}
</g>
