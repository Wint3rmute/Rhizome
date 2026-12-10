<svelte:options namespace="svg" />

<script lang="ts">
  // A plus centred on a point, with four equal arms (see stroke.ts).
  import { crosshairPath, HAIRLINE } from "./stroke";

  interface Props {
    cx: number;
    cy: number;
    /** Length of each arm from the centre, in world units. */
    arm: number;
    stroke?: string | undefined;
    strokeWidth?: number;
    class?: string | undefined;
  }

  let {
    cx,
    cy,
    arm,
    stroke,
    strokeWidth = HAIRLINE,
    class: className,
  }: Props = $props();
</script>

<path
  class={className}
  d={crosshairPath(cx, cy, arm)}
  fill="none"
  {stroke}
  stroke-width={strokeWidth}
/>
