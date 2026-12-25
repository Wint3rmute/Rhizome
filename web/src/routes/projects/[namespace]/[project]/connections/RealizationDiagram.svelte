<script lang="ts">
  // The breakdown drawn as a Rhizome diagram: the places of a route as
  // component boxes and a connection per hop below them, from the parts that
  // Modeling draws. Only the layout is its own (./routeLayout, ./drawing).
  // It is read-only: a click selects a hop and nothing can be moved.
  import { tick } from "svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin, resolveModelIcon } from "../../../../../iconHelper";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import DiagramConnectionBody from "../modeling/DiagramConnectionBody.svelte";
  import DiagramNodeBody from "../modeling/DiagramNodeBody.svelte";
  import DiagramPortLabel from "../modeling/DiagramPortLabel.svelte";
  import { arrowheadPoints, elbowPath, type Box } from "../modeling/geometry";
  import Grid from "../modeling/primitives/Grid.svelte";
  import Pin from "../modeling/primitives/Pin.svelte";
  import { EMPHASIS, HAIRLINE } from "../modeling/primitives/stroke";
  import {
    ancestry,
    blocker,
    pathOf,
    warning,
    type Breakdown,
    type Occurrence,
  } from "./breakdown";
  import {
    columnX,
    componentLabel,
    connector,
    connectorTip,
    fitFrame,
    MARGIN,
    measure,
    occupied,
    paintOrder,
    PIN,
    portTags,
    rowY,
    spansOf,
    TAG,
    type Span,
  } from "./drawing";
  import { layout, routeList } from "./routeLayout";

  let {
    graph,
    selected,
    limit,
    select,
  }: {
    graph: Breakdown;
    selected: Occurrence;
    limit: number;
    select: (node: Occurrence) => void;
  } = $props();
  let available = $state(0);
  let room = $state(0);
  let region: HTMLElement;
  const compact = $derived(available > 0 && available < 600);
  const drawing = $derived(layout(graph.root, limit, graph.keys));
  const lineage = $derived(ancestry(selected));

  const frame = $derived(
    fitFrame({ width: available, height: room }, measure(drawing, limit)),
  );
  const spans = $derived(spansOf(drawing, frame, limit));
  const placed = $derived(new Map(spans.map((span) => [span.node, span])));
  const selectedSpan = $derived(placed.get(selected));
  const ports = $derived(portTags(drawing, selected, frame.box));
  // Connectors share the stem below their parent: the path to the selected
  // hop is drawn over the ones to incomplete hops, and those over the rest.
  const connectors = $derived(
    spans
      .flatMap((span) => {
        const parent = span.node.parent && placed.get(span.node.parent);
        const rank = lineage.includes(span.node)
          ? 2
          : Number(!span.node.entry.complete);
        return parent
          ? [{ span, rank, path: connector(frame, spans, parent, span) }]
          : [];
      })
      .sort((a, b) => a.rank - b.rank),
  );
  const CONNECTOR_COLORS = [
    "var(--line-strong)",
    "var(--warning)",
    "var(--accent)",
  ];
  // Every visit to the selected connection takes the accent. Only the
  // selected one is drawn solid.
  function colorOf(node: Occurrence) {
    if (node.entry === selected.entry) return "var(--accent)";
    return !node.entry.complete || warning(node)
      ? "var(--warning)"
      : "var(--line-strong)";
  }

  // The drawing sits in the middle of the area. The half pixel puts strokes
  // on whole pixels instead of across two.
  const paper = $derived({
    width: Math.max(available, Math.ceil(frame.width * frame.zoom)),
    height: Math.max(room, Math.ceil(frame.height * frame.zoom)),
  });
  function centred(outer: number, inner: number) {
    const before = Math.round((outer - inner * frame.zoom) / 2) + 0.5;
    return -before / frame.zoom - MARGIN;
  }
  const view = $derived({
    x: centred(paper.width, frame.width),
    y: centred(paper.height, frame.height),
    width: paper.width / frame.zoom,
    height: paper.height / frame.zoom,
  });
  // Puts an element over a box of the drawing. `outer` is the box of the
  // element around it.
  function over(box: Box, outer: Box = view) {
    const px = (length: number) => `${String(length * frame.zoom)}px`;
    return `left: ${px(box.x - outer.x)}; top: ${px(box.y - outer.y)}; width: ${px(box.width)}; height: ${px(box.height)}`;
  }
  // The whole wire takes the click, like a connection in Modeling.
  function hitArea({ a, b, y }: Span): Box {
    return { x: Math.min(a, b), y: y - 10, width: Math.abs(b - a), height: 20 };
  }

  // Keep the selected hop in view when the selection (including a different
  // occurrence of a shared link), the number of layers or the switch between
  // diagram and list changes. A recompile replaces every span and must not
  // move the viewport.
  const viewKey = $derived(
    JSON.stringify([lineage.map((n) => n.entry.ref), limit, compact]),
  );
  $effect(() => {
    if (!viewKey) return;
    // The list replaces the diagram only after the width has been measured.
    void tick().then(() =>
      region
        ?.querySelector('[aria-pressed="true"]')
        ?.scrollIntoView({ block: "nearest", inline: "center" }),
    );
  });
</script>

<section
  aria-label="Realization diagram"
  bind:this={region}
  bind:clientWidth={available}
  bind:clientHeight={room}
  class="relative min-h-44 flex-1 overflow-auto bg-(--bg)"
>
  {#if !compact}
    <div
      class="relative"
      style:width={paper.width + "px"}
      style:height={paper.height + "px"}
      style:font-size={TAG.font * frame.zoom + "px"}
    >
      <svg
        width={paper.width}
        height={paper.height}
        viewBox="{view.x} {view.y} {view.width} {view.height}"
        class="diagram-text absolute inset-0"
      >
        <Grid box={view} />
        <g aria-hidden="true">
          {#each drawing.columns as _, i (i)}
            {const x = $derived(columnX(frame, i))}
            {const bottom = $derived(
              rowY(frame, drawing.lastRows[i] ?? 0) + 10,
            )}
            {const own = $derived(
              selectedSpan && [selectedSpan.a, selectedSpan.b].includes(x)
                ? selectedSpan.y
                : frame.box.height,
            )}
            {@render guide(x, frame.box.height, own, "var(--accent)")}
            {@render guide(x, own, bottom, "var(--line-strong)")}
          {/each}
          {#each connectors as { span, rank, path } (span.node)}
            {const tip = $derived(connectorTip(span))}
            <path
              d="{path}M{tip.x - 4},{tip.y - 5}L{tip.x},{tip.y}L{tip.x +
                4},{tip.y - 5}"
              stroke={CONNECTOR_COLORS[rank]}
              stroke-width={rank === 2 ? EMPHASIS : HAIRLINE}
              fill="none"
            />
          {/each}
          {#each paintOrder(spans, selected) as { node, a, b, cx, y, label } (node)}
            {const color = $derived(colorOf(node))}
            {const on = $derived(node === selected)}
            {const cause = $derived(blocker(node.entry))}
            {const edge = $derived((Math.sign(b - a) * PIN) / 2)}
            {const from = $derived({ x: a + edge, y })}
            {const tip = $derived({ x: b - edge, y })}
            <g stroke-width={on ? EMPHASIS : HAIRLINE}>
              <DiagramConnectionBody
                {label}
                path={elbowPath(from.x, y, tip.x, y, "horizontal")}
                heads={[arrowheadPoints(tip, from, "horizontal")]}
                x={cx}
                {y}
                {color}
                selected={on}
                status={node.entry.complete
                  ? undefined
                  : builtin(
                      cause ? "triangle-exclamation-point" : "circle-dashed",
                    )}
                statusColor="var(--warning)"
                labelFill={cause ? "var(--warning-tint)" : undefined}
              />
            </g>
            {#each [a, b] as end (end)}
              <Pin
                cx={end}
                cy={y}
                size={PIN}
                stroke={color}
                strokeWidth={on ? EMPHASIS : HAIRLINE}
                fill="var(--bg)"
              />
            {/each}
          {/each}
        </g>
        {#each drawing.columns as key, i (i)}
          {const component = $derived(graph.components.get(key))}
          <svg
            data-testid="breakdown-place"
            x={columnX(frame, i) - frame.box.width / 2}
            overflow="visible"
          >
            <title>{key}</title>
            <DiagramNodeBody
              label={componentLabel(key, frame)}
              width={frame.box.width}
              height={frame.box.height}
              icon={resolveModelIcon(component?.icon)?.icon ?? null}
              color={component?.color}
              border={component?.border}
              font={component?.font}
            />
            {#each ports[i] ?? [] as port (port.side)}
              <g transform="translate({port.x}, {port.y})">
                <DiagramPortLabel
                  label={port.label}
                  side={port.side}
                  color={component?.color}
                />
              </g>
            {/each}
          </svg>
        {/each}
      </svg>
      {#each spans as span (span.node)}
        {const { node } = $derived(span)}
        {const { entry } = $derived(node)}
        {const area = $derived(hitArea(span))}
        {const { name, note } = $derived(occupied(span))}
        <button
          type="button"
          class="hop"
          aria-pressed={node === selected}
          title={`${pathOf(entry)} · ${entry.protocol || "No protocol"} · ${entry.from}/${entry.from_port} → ${entry.to}/${entry.to_port}`}
          style={over(area)}
          onclick={() => select(node)}
        >
          <span class="name" style={over(name, area)}>
            <span class="sr-only">{entry.ref.label}</span>
          </span>
          <span
            class={["note", span.aside && "aside"]}
            style={note && over(note, area)}
          >
            {@render traits(node, span.aside)}
            {#if warning(node)}
              <Icon
                icon={builtin("triangle-exclamation-point")}
                class="text-warning-ink"
              /><span class="flag">{warning(node)}</span>
            {/if}
          </span>
        </button>
      {/each}
    </div>
  {:else}
    {#each routeList(graph.root, limit) as node (node)}
      {const entry = $derived(node.entry)}
      <button
        type="button"
        aria-pressed={node === selected}
        onclick={() => select(node)}
        class="w-full text-left flex items-center justify-between gap-2 p-3 border-b border-line aria-pressed:bg-(--accent-tint)"
        style:padding-left={Math.min(node.depth, 5) * 14 + "px"}
      >
        <span class="min-w-0 flex flex-col gap-1">
          <span class="max-w-full truncate font-mono font-semibold">
            {entry.ref.label}
          </span>
          <span class="flex items-center gap-1 max-w-full text-muted text-xs">
            {@render traits(node, false)}
          </span>
          {#if warning(node)}<span class="text-warning-ink">
              {warning(node)}
            </span>{/if}
        </span>
        <span class="font-mono text-muted text-right wrap-anywhere">
          {keyWithinRoot(entry.from)} → {keyWithinRoot(entry.to)}
        </span>
      </button>
    {/each}
  {/if}
</section>

{#snippet guide(x: number, from: number, to: number, stroke: string)}
  {#if to > from}
    <line
      x1={x}
      x2={x}
      y1={from}
      y2={to}
      {stroke}
      stroke-width={HAIRLINE}
      opacity=".7"
      stroke-dasharray="2 4"
    />
  {/if}
{/snippet}

<!-- `brief` leaves out what the hops drawn below already show. -->
{#snippet traits(node: Occurrence, brief: boolean)}
  {const entry = $derived(node.entry)}
  {#if !entry.complete}
    <!-- In the diagram this icon stands in front of the name. -->
    {#if compact}
      <Icon
        icon={builtin(
          blocker(entry) ? "triangle-exclamation-point" : "circle-dashed",
        )}
        class="size-3.5 shrink-0 text-warning-ink"
      />
    {/if}
    <span class="sr-only">{blocker(entry) ? "Blocker" : "Incomplete"}</span>
  {:else if entry.realized_by.length === 0}
    <Icon
      icon={builtin("leaf")}
      class="size-3.5 shrink-0 text-success-ink"
    /><span class="sr-only">Leaf</span>
  {:else if !brief}
    <Icon icon={builtin("layers")} class="size-3.5 shrink-0" />
  {/if}
  <span class={brief ? "sr-only" : "truncate"}>
    {entry.protocol || "No protocol"}
  </span>
  {#if node.copies.length > 1}
    <Icon icon={builtin("link-2")} class="size-3.5 shrink-0" /><span
      class="sr-only"
    >
      Shared
    </span>
  {/if}
{/snippet}

<style>
  .hop,
  .name,
  .note {
    position: absolute;
  }
  .hop {
    scroll-margin-block: 36px;
    cursor: pointer;
  }
  .hop:focus-visible {
    outline: none;
  }
  .hop:focus-visible .name {
    z-index: 1;
    box-shadow: var(--focus-ring);
  }
  /* The line under a name (NOTE in ./drawing), clear of the grid. */
  .note {
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: calc(3em / 9);
    box-sizing: content-box;
    margin-inline: -2px;
    padding-inline: 2px;
    font-family: var(--font-mono);
    line-height: calc(10em / 9);
    color: var(--muted);
    background: var(--bg);
  }
  .aside {
    justify-content: flex-start;
  }
  .note :global(svg) {
    align-self: center;
    flex: none;
    width: calc(10em / 9);
    height: calc(10em / 9);
  }
  .flag {
    font-family: var(--font-sans);
    white-space: nowrap;
    color: var(--warning);
  }
</style>
