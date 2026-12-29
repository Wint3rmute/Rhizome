<svelte:options namespace="svg" />

<script lang="ts">
  // The background grid over a stretch of the canvas: hairlines every 10
  // world units at 45% of `grid-line`, every 100 in `grid-line`, with a
  // plus-mark where those cross (shown by `.grid-plus` in app.css). Its lines
  // land on world multiples whatever `box` covers, so the grid doubles as a
  // snapping guide and pans and zooms with the SVG's viewBox.
  //
  // Each tile draws its lines through its middle and is shifted back by half
  // a tile, so they land on world coordinates and no stroke touches the
  // tile's clipped edge (`centredTile` in stroke.ts). The 10-unit tile sits
  // inside the 100-unit one, which `patternUnits="userSpaceOnUse"` ties to
  // whatever fills with it.
  import Crosshair from "./Crosshair.svelte";
  import { centredTile, HAIRLINE, type Box } from "./stroke";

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

  const minor = centredTile(10, 100);
  const major = centredTile(100);
</script>

{#snippet lines(size: number, at: number, opacity: number)}
  {#each [`M${String(at)} 0V${String(size)}`, `M0 ${String(at)}H${String(size)}`] as d (d)}
    <!-- Two paths, so the crossing is drawn twice, a little darker. -->
    <path
      {d}
      stroke="var(--grid-line)"
      stroke-opacity={opacity}
      stroke-width={HAIRLINE}
    />
  {/each}
{/snippet}

<defs>
  <pattern
    id="Grid-g10"
    x={minor.offset}
    y={minor.offset}
    width="10"
    height="10"
    patternUnits="userSpaceOnUse"
  >
    {@render lines(10, minor.linePosition, 0.45)}
  </pattern>
  <pattern
    id="Grid-g100"
    x={major.offset}
    y={major.offset}
    width="100"
    height="100"
    patternUnits="userSpaceOnUse"
  >
    <rect width="100" height="100" fill="url(#Grid-g10)" />
    {@render lines(100, major.linePosition, 1)}
    <Crosshair
      class="grid-plus"
      cx={major.linePosition}
      cy={major.linePosition}
      arm={6}
      stroke="var(--line-strong)"
      strokeWidth={HAIRLINE}
    />
  </pattern>
</defs>
<!-- svelte-ignore a11y_no_static_element_interactions -->
<rect
  data-testid={testid}
  fill={visible ? "url(#Grid-g100)" : "transparent"}
  x={box.x}
  y={box.y}
  width={box.width}
  height={box.height}
  {onpointerdown}
  {ondblclick}
/>
