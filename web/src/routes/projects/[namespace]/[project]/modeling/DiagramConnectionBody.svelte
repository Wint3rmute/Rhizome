<svelte:options namespace="svg" />

<script module lang="ts">
  import { builtin } from "../../../../../iconHelper";

  // What stands in front of the name of a connection that is not realized.
  const STATUS = {
    incomplete: { icon: builtin("circle-dashed"), fill: undefined },
    blocker: {
      icon: builtin("triangle-exclamation-point"),
      fill: "var(--warning-tint)",
    },
  };
</script>

<script lang="ts">
  // One drawn connection: its line, its arrowheads, its name and what there
  // is to say below that. The line is solid: dashes are for realizations and
  // for connections that are still being drawn. The canvas owns the
  // surrounding <g>: event handlers, opacity, and the stroke width, which it
  // animates there and the line inherits.
  import DiagramCaption from "./DiagramCaption.svelte";
  import DiagramTag from "./DiagramTag.svelte";
  import type { DrawnEdge } from "./drawing";

  let {
    drawn,
    color,
    interactive = false,
    focusFrame = false,
    onLabelHover,
  }: {
    drawn: DrawnEdge;
    /** Colour of the line, the arrowheads and the name's frame. */
    color: string;
    /** Let clicks on the line and the name select the connection. */
    interactive?: boolean;
    /** Frame the name while the keyboard is on the connection. */
    focusFrame?: boolean;
    onLabelHover?:
      ((item: DrawnEdge | null, event: MouseEvent) => void) | undefined;
  } = $props();

  let { edge, path, heads, tag, caption } = $derived(drawn);
  let mark = $derived(edge.status && STATUS[edge.status]);
</script>

{#if interactive}
  <path d={path} stroke="transparent" stroke-width="14" fill="none" />
{/if}
<path
  class="diagram-edge-line"
  d={path}
  stroke={color}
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
<!-- Before the name, whose focus frame reaches over it. -->
{#if edge.caption && caption}
  <DiagramCaption
    parts={edge.caption.parts}
    opacity={edge.caption.opacity}
    place={caption}
  />
{/if}
<g
  data-testid="diagram-connection-label"
  role="group"
  aria-label={edge.label}
  class={[edge.selected && "diagram-label--highlighted"]}
  onmouseenter={onLabelHover
    ? (event) => onLabelHover?.(drawn, event)
    : undefined}
  onmouseleave={onLabelHover
    ? (event) => onLabelHover?.(null, event)
    : undefined}
>
  <DiagramTag
    label={edge.label}
    {tag}
    stroke={color}
    fill={mark?.fill}
    icon={mark?.icon}
    {interactive}
    {focusFrame}
  />
</g>
