<svelte:options namespace="svg" />

<script lang="ts" module>
  import { buildGraduatedGridPatterns } from "../grid";

  // Every canvas draws the same ladder (see ../grid.ts), so it is built once.
  // Tweak the ladder there and every canvas follows.
  const patterns = buildGraduatedGridPatterns();
  // The coarsest level draws every finer level beneath it.
  const fill = `url(#${patterns[patterns.length - 1]?.id ?? "Grid"})`;
</script>

<script lang="ts">
  // The graduated background grid over a stretch of the canvas. Its lines
  // land on world multiples whatever `box` covers, so the grid doubles as a
  // snapping guide and pans and zooms with the SVG's viewBox.
  import GridPatterns from "./GridPatterns.svelte";
  import type { Box } from "./stroke";

  interface Props {
    /** The stretch to cover, in world units. */
    box: Box;
    /** Off, the area still takes pointer events. */
    visible?: boolean;
    testid?: string | undefined;
    onpointerdown?: ((event: PointerEvent) => void) | undefined;
    ondblclick?: ((event: MouseEvent) => void) | undefined;
  }

  let {
    box,
    visible = true,
    testid,
    onpointerdown,
    ondblclick,
  }: Props = $props();
</script>

<defs><GridPatterns {patterns} /></defs>
<!-- svelte-ignore a11y_no_static_element_interactions -->
<rect
  data-testid={testid}
  fill={visible ? fill : "transparent"}
  x={box.x}
  y={box.y}
  width={box.width}
  height={box.height}
  {onpointerdown}
  {ondblclick}
/>
