<script lang="ts">
  // What realizes a connection, layer by layer. With room for it this is a
  // diagram like any other in Rhizome, laid out by ./breakdownScene, on a
  // narrow screen it is a list. It is read-only: a click selects a hop.
  import { tick } from "svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import DiagramSceneView from "../modeling/DiagramSceneView.svelte";
  import {
    ancestry,
    blocker,
    warning,
    type Breakdown,
    type Occurrence,
  } from "./breakdown";
  import {
    breakdownScene,
    fitFrame,
    hopId,
    measure,
    occupied,
    onPaper,
    spokenHop,
    traits,
  } from "./breakdownScene";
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
  const compact = $derived(available > 0 && available < 600);
  const drawing = $derived(layout(graph.root, limit, graph.keys));
  const hops = $derived(
    new Map(drawing.nodes.map(({ node }) => [hopId(node), node])),
  );

  const area = $derived({ width: available, height: room });
  const frame = $derived(fitFrame(area, measure(drawing, limit)));
  const scene = $derived(
    breakdownScene(graph, drawing, frame, selected, limit),
  );
  const paper = $derived(onPaper(frame, area));

  // Another connection, or more or fewer of its layers, is another view: the
  // diagram glides there, as between two diagrams in Modeling.
  const root = $derived(JSON.stringify(graph.root.entry.ref));
  const viewKey = $derived(`${root} ${String(limit)}`);

  // Where the selected hop is, or will be once the diagram has settled.
  const target = $derived.by(() => {
    const hop = scene.edges.find((edge) => edge.selected);
    if (!hop) return;
    const { name } = occupied(hop);
    const { x, y, zoom } = paper.camera;
    return {
      left: (name.x - x) * zoom,
      top: (name.y - y) * zoom,
      width: name.width * zoom,
      height: name.height * zoom,
    };
  });

  let region: HTMLElement;
  let anchor = $state<HTMLElement>();
  let view = $state<DiagramSceneView>();
  $effect.pre(() => {
    void root;
    region?.scrollTo(0, 0);
  });
  // Scrolling moves the paper at once, and so does the browser when the paper
  // gets smaller. What a glide starts from has to stay where it is on screen.
  let scrolled = { x: 0, y: 0 };
  function position() {
    return { x: region.scrollLeft, y: region.scrollTop };
  }
  function holdStill() {
    const now = position();
    view?.hold(now.x - scrolled.x, now.y - scrolled.y);
    scrolled = now;
  }
  $effect(() => {
    void paper;
    holdStill();
  });
  // Keep the selected hop in view when the selection (including a different
  // occurrence of a shared link), the number of layers or the switch between
  // diagram and list changes. A recompile replaces every hop and must not
  // move the viewport.
  const inView = $derived(
    JSON.stringify([
      ancestry(selected).map((n) => n.entry.ref),
      limit,
      compact,
    ]),
  );
  $effect(() => {
    void inView;
    // The diagram or the list is there only once the width has been measured.
    void tick().then(() => {
      if (!region) return;
      const hop = compact
        ? region.querySelector('[aria-pressed="true"]')
        : anchor;
      hop?.scrollIntoView({ block: "nearest", inline: "center" });
      holdStill();
    });
  });
</script>

<section
  aria-label="Realization diagram"
  bind:this={region}
  bind:clientWidth={available}
  bind:clientHeight={room}
  onscroll={() => (scrolled = position())}
  class="min-h-44 flex-1 overflow-auto bg-(--bg)"
>
  {#if compact}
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
            {#if !entry.complete}
              {const cause = $derived(blocker(entry))}
              <Icon
                icon={builtin(
                  cause ? "triangle-exclamation-point" : "circle-dashed",
                )}
                class="size-3.5 shrink-0 text-warning-ink"
              />
              <span class="sr-only">{cause ? "Blocker" : "Incomplete"}</span>
            {/if}
            {#each traits(node) as { icon, text, spoken, tone } (icon ?? text)}
              {#if icon}
                <Icon
                  icon={builtin(icon)}
                  class="size-3.5 shrink-0 {tone === 'success'
                    ? 'text-success-ink'
                    : ''}"
                />
              {/if}
              {#if spoken}<span class="sr-only">{spoken}</span>{/if}
              {#if text}<span class="truncate">{text}</span>{/if}
            {/each}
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
  {:else if available}
    <div
      class="relative"
      style:width={paper.width + "px"}
      style:height={paper.height + "px"}
    >
      <DiagramSceneView
        bind:this={view}
        {scene}
        {viewKey}
        camera={paper.camera}
        gridVisible
        edgeLabel={(edge) => {
          const node = hops.get(edge.id);
          return node ? spokenHop(node) : edge.label;
        }}
        onEdgeClick={(_, { id }) => {
          const node = hops.get(id);
          if (node) select(node);
        }}
      />
      {#if target}
        <div
          bind:this={anchor}
          aria-hidden="true"
          class="absolute scroll-my-9 pointer-events-none"
          style:left={target.left + "px"}
          style:top={target.top + "px"}
          style:width={target.width + "px"}
          style:height={target.height + "px"}
        ></div>
      {/if}
    </div>
  {/if}
</section>
