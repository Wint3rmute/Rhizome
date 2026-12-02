<script lang="ts">
  // Draws a Lucide icon (see iconHelper.ts) as a line drawing in
  // currentColor. Stroke width is in Lucide's 24-unit grid, per the brand
  // book: ICON_STROKE_UI for UI icons, ICON_STROKE_EMPHASIS in buttons,
  // status blocks and toasts, ICON_STROKE_FINE on canvas components and in
  // empty states. Extra attributes (class, width, height, x, y, aria-*)
  // pass through to the <svg>, so it also nests inside an SVG scene.
  import type { SVGAttributes } from "svelte/elements";
  import { ICON_STROKE_UI, type ResolvedIcon } from "../iconHelper";

  let {
    icon,
    strokeWidth = ICON_STROKE_UI,
    ...rest
  }: {
    icon: ResolvedIcon;
    strokeWidth?: number;
  } & SVGAttributes<SVGSVGElement> = $props();
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={strokeWidth}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  data-icon={icon.name}
  {...rest}
>
  {#each icon.nodes as [tag, attrs], i (i)}
    <svelte:element this={tag} {...attrs} />
  {/each}
</svg>
