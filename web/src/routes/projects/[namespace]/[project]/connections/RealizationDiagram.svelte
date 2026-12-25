<script lang="ts">
  import { tick } from "svelte";
  import ComponentIcon from "../../../../../components/ComponentIcon.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import GridPatterns from "../modeling/primitives/GridPatterns.svelte";
  import Pin from "../modeling/primitives/Pin.svelte";
  import { HAIRLINE, EMPHASIS } from "../modeling/primitives/stroke";
  import { buildGraduatedGridPatterns } from "../modeling/grid";
  import {
    ancestry,
    blocker,
    pathOf,
    type Breakdown,
    type Occurrence,
  } from "./breakdown";
  import { clearRun, layout, routeList } from "./routeLayout";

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
  const patterns = buildGraduatedGridPatterns();
  let available = $state(0);
  let room = $state(0);
  let region: HTMLElement;
  const compact = $derived(available > 0 && available < 600);
  const drawing = $derived(layout(graph.root, limit, graph.keys));
  const width = $derived(Math.max(available, drawing.columns.length * 132));
  const margin = $derived(Math.min(78, width / (drawing.columns.length * 2)));
  // Spend spare height on whitespace. On shorter screens, tighten only
  // the gaps, preserving label sizes and scrolling once the rows no longer fit.
  const rowsBetween = $derived(drawing.rows - 1);
  const tight = $derived(room < 158 + rowsBetween * 88);
  const firstY = $derived(tight ? 88 : 110);
  const bottomSpace = $derived(
    tight && !drawing.nodes.some((n) => warning(n.node)) ? 32 : 48,
  );
  const pitch = $derived(
    Math.min(
      88,
      Math.max(
        68,
        Math.floor((room - firstY - bottomSpace) / Math.max(1, rowsBetween)),
      ),
    ),
  );
  const height = $derived(firstY + rowsBetween * pitch + bottomSpace);
  const lineage = $derived(ancestry(selected));
  function x(col: number) {
    return Math.round(
      margin + (col * (width - 2 * margin)) / (drawing.columns.length - 1),
    );
  }
  const spans = $derived(
    drawing.nodes.map(({ node, entry, from, to, row }) => {
      const a = x(from),
        b = x(to);
      return {
        node,
        entry,
        a,
        b,
        cx: Math.round((a + b) / 2),
        cy: firstY + row * pitch,
        dir: Math.sign(b - a),
        // Leave room for the arrowhead beside a selected hop's handles.
        width: Math.min(202, Math.abs(a - b) - 48),
      };
    }),
  );
  const positions = $derived(new Map(spans.map((span) => [span.node, span])));
  // When parallel spans occupy several rows, a straight line down the
  // middle would make one sibling look like a child of another. Find a
  // clear vertical run beside the intervening labels.
  function connector(
    parent: { cx: number; cy: number },
    cx: number,
    y: number,
    cy: number,
  ) {
    const top = parent.cy + pitch / 2;
    const bottom = cy - pitch / 2;
    const start = `${parent.cx},${parent.cy + 24} ${parent.cx},${top}`;
    const end = `${cx},${bottom} ${cx},${y}`;
    if (top === bottom) return `${start} ${end}`;
    const clear = clearRun(
      spans.filter((s) => s.cy > top && s.cy < bottom),
      cx,
      parent.cx,
      // A hop further down gets its own run, straight above it.
      spans.filter((s) => s.cy > cy).map((s) => s.cx),
    );
    return `${start} ${clear},${top} ${clear},${bottom} ${end}`;
  }
  const selectedSpan = $derived(positions.get(selected));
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
  function warning(node: Occurrence) {
    const flags = [];
    if (node.hop?.on_route === false) flags.push("Off route");
    if (node.hop?.compatible === false) flags.push("Incompatible");
    return flags.join(" · ");
  }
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
      class="paper"
      style:width={width + "px"}
      style:min-height={height + "px"}
    >
      <svg
        width="100%"
        height="100%"
        class="absolute inset-0"
        aria-hidden="true"
      >
        <defs><GridPatterns {patterns} /></defs>
        <rect
          width="100%"
          height="100%"
          opacity=".55"
          fill="url(#{patterns.at(-1)?.id})"
        />
      </svg>
      <div class="relative my-auto" style:height={height + "px"}>
        <svg {width} {height} class="absolute inset-0" aria-hidden="true">
          {#each drawing.columns as _, i (i)}
            {const at = $derived(x(i))}
            <line
              x1={at}
              x2={at}
              y1="62"
              y2={firstY + (drawing.lastRows[i] ?? 0) * pitch + 14}
              stroke={at === selectedSpan?.a || at === selectedSpan?.b
                ? "var(--accent)"
                : "var(--line-strong)"}
              stroke-width={HAIRLINE}
              opacity=".7"
              stroke-dasharray="2 4"
            />
          {/each}
          {#each spans as { node, cx, cy } (node)}
            {const parent = $derived(node.parent && positions.get(node.parent))}
            {#if parent}
              {const y = $derived(cy - (node === selected ? 31 : 26))}
              {const active = $derived(lineage.includes(node))}
              <g
                stroke={!node.entry.complete
                  ? "var(--warning)"
                  : active
                    ? "var(--accent)"
                    : "var(--line-strong)"}
                stroke-width={active || !node.entry.complete
                  ? EMPHASIS
                  : HAIRLINE}
                fill="none"
              >
                <polyline points={connector(parent, cx, y, cy)} />
                <polyline
                  points={`${cx - 4},${y - 5} ${cx},${y} ${cx + 4},${y - 5}`}
                />
              </g>
            {/if}
          {/each}
          {#each spans as { node, a, b, cy, dir } (node)}
            {const on = $derived(node === selected)}
            {const ink = $derived(
              on || node.entry === selected.entry
                ? "var(--accent)"
                : warning(node)
                  ? "var(--warning)"
                  : "var(--line-strong)",
            )}
            <line
              x1={a}
              x2={b}
              y1={cy}
              y2={cy}
              stroke={ink}
              stroke-width={on ? EMPHASIS : HAIRLINE}
              stroke-dasharray={on ? undefined : "4 4"}
            />
            <polyline
              stroke={ink}
              stroke-width={EMPHASIS}
              fill="none"
              points={`${b - dir * 13},${cy - 4} ${b - dir * 9},${cy} ${b - dir * 13},${cy + 4}`}
            />
            {#each [a, b] as end (end)}
              <Pin cx={end} {cy} size={7} stroke={ink} fill="var(--surface)" />
            {/each}
          {/each}
          {#if selectedSpan}
            {#each [selectedSpan.a, selectedSpan.b] as end (end)}
              <Pin
                cx={end}
                cy={selectedSpan.cy}
                size={7}
                stroke="var(--accent)"
                strokeWidth={EMPHASIS}
                fill="var(--surface)"
              />
            {/each}
          {/if}
        </svg>
        {#each drawing.columns as key, i (i)}
          {const component = $derived(graph.components.get(key))}
          <div
            class="place"
            style:left={x(i) + "px"}
            style:max-width={2 * margin - 4 + "px"}
            title={key}
          >
            <span
              class="grid size-7 place-items-center border border-line bg-(--surface)"
            >
              <ComponentIcon
                icon={component?.icon}
                color={component?.color}
                size="lg"
                strokeWidth={1.5}
              />
            </span>
            <span class="truncate max-w-full font-mono bg-(--bg) px-1">
              {keyWithinRoot(key)}
            </span>
          </div>
        {/each}
        {#each spans as { node, entry, cx, cy, width: box } (node)}
          <button
            type="button"
            class={[
              "hop",
              {
                cause: blocker(entry),
                shared: entry === selected.entry && node !== selected,
              },
            ]}
            aria-pressed={node === selected}
            title={`${pathOf(entry)} · ${entry.from}/${entry.from_port} → ${entry.to}/${entry.to_port}`}
            style:left={cx + "px"}
            style:top={cy + "px"}
            style:width={box + "px"}
            onclick={() => select(node)}
          >
            {@render label(node)}
            {#if warning(node)}<span class="flag">{warning(node)}</span>{/if}
          </button>
        {/each}
      </div>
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
          {@render label(node)}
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

{#snippet label(node: Occurrence)}
  {const entry = $derived(node.entry)}
  <span class="max-w-full truncate font-mono font-semibold">
    {entry.ref.label}
  </span>
  <span class="flex items-center gap-1 max-w-full text-muted text-xs">
    {#if !entry.complete}
      <Icon
        icon={builtin(
          blocker(entry) ? "triangle-exclamation-point" : "circle-dashed",
        )}
        class="size-3.5 shrink-0 text-warning-ink"
      />
      <span class="sr-only">{blocker(entry) ? "Blocker" : "Incomplete"}</span>
    {:else if entry.realized_by.length === 0}
      <Icon
        icon={builtin("leaf")}
        class="size-3.5 shrink-0 text-success-ink"
      /><span class="sr-only">Leaf</span>
    {:else}
      <Icon icon={builtin("layers")} class="size-3.5 shrink-0" />
    {/if}
    <span class="truncate">{entry.protocol || "No protocol"}</span>
    {#if node.copies.length > 1}
      <Icon icon={builtin("link-2")} class="size-3.5 shrink-0" /><span
        class="sr-only"
      >
        Shared
      </span>
    {/if}
  </span>
{/snippet}

<style>
  .paper {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .place,
  .hop {
    scroll-margin-block: 26px;
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
  }
  .place {
    top: 12px;
    transform: translateX(-50%);
    width: 152px;
    gap: 3px;
  }
  .hop {
    transform: translate(-50%, -50%);
    height: 48px;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    padding: 0 6px;
    cursor: pointer;
    gap: 2px;
  }
  .hop:hover,
  .hop[aria-pressed="true"],
  .shared {
    border-color: var(--accent);
    background: var(--accent-tint);
  }
  .cause {
    border-color: var(--warning);
    background: var(--warning-tint);
  }
  .hop[aria-pressed="true"] {
    outline: 1px solid var(--accent);
    outline-offset: 3px;
  }
  .hop[aria-pressed="true"]::before,
  .hop[aria-pressed="true"]::after {
    content: "";
    position: absolute;
    top: 50%;
    width: 6px;
    height: 6px;
    background: var(--surface);
    border: 1px solid var(--accent);
    transform: translateY(-50%);
  }
  .hop[aria-pressed="true"]::before {
    left: -8px;
  }
  .hop[aria-pressed="true"]::after {
    right: -8px;
  }
  .shared {
    outline: 1px dashed var(--accent);
    outline-offset: 3px;
  }
  .flag {
    position: absolute;
    /* On the border, clear of the connector that leaves the hop below. */
    top: calc(100% - 5px);
    white-space: nowrap;
    font-size: 11px;
    color: var(--warning);
    background: var(--warning-tint);
    padding-inline: 3px;
  }
</style>
