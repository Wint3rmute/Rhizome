<script lang="ts">
  // What realizes a connection, layer by layer. With room for it this is a
  // diagram like any other in Rhizome, laid out in Rust, on a narrow screen it
  // is a list. It is read-only: a click selects a hop.
  import { tick } from "svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import DiagramSceneView from "../modeling/DiagramSceneView.svelte";
  import { buildReadOnlyScene } from "../modeling/scene";
  import { ancestry, type Breakdown, type Occurrence } from "./breakdown";

  let {
    graph,
    selected,
    limit,
    select,
    preview,
  }: {
    graph: Breakdown;
    selected: Occurrence;
    limit: number;
    preview: Occurrence | undefined;
    select: (node: Occurrence) => void;
  } = $props();
  let available = $state(0);
  let room = $state(0);
  // The diagram and the paper it is on. The list needs neither.
  const wide = $derived(available >= 600);
  const paper = $derived(
    wide
      ? graph.sheet(
          preview && preview.depth <= limit ? preview : selected,
          limit,
          available,
          room,
        )
      : undefined,
  );

  // Another connection, or more or fewer of its layers, is another view: the
  // diagram glides there, as between two diagrams in Modeling.
  const root = $derived(JSON.stringify(graph.root.entry.ref));
  const viewKey = $derived(
    JSON.stringify([root, limit, graph.list(limit).map((n) => n.id)]),
  );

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
  function position(element: HTMLElement) {
    return { x: element.scrollLeft, y: element.scrollTop };
  }
  function holdStill() {
    if (!region) return;
    const now = position(region);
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
  // A phone initially measures the list before the panes become drawers.
  // Reveal the row again once it has its final wrapping width.
  const inView = $derived(
    JSON.stringify([
      ancestry(selected).map((n) => n.entry.ref),
      limit,
      wide ? "diagram" : available,
    ]),
  );
  $effect(() => {
    void inView;
    // The diagram or the list is there only once the width has been measured.
    void tick().then(() => {
      if (!region) return;
      const hop = wide ? anchor : region.querySelector('[aria-pressed="true"]');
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
  onscroll={(event) => (scrolled = position(event.currentTarget))}
  class="min-h-44 flex-1 overflow-auto bg-(--bg)"
>
  {#if paper}
    <div
      class="relative"
      style:width={paper.width + "px"}
      style:height={paper.height + "px"}
    >
      <DiagramSceneView
        bind:this={view}
        scene={buildReadOnlyScene(paper.scene)}
        {viewKey}
        camera={paper.camera}
        gridVisible
        edgeLabel={({ id, label }) => graph.hops.get(id)?.spoken ?? label}
        onEdgeClick={(_, { id }) => {
          const node = graph.hops.get(id);
          if (node) select(node);
        }}
      />
      <!-- Where the selected hop is, or will be once the diagram has settled. -->
      <div
        bind:this={anchor}
        aria-hidden="true"
        class="absolute scroll-my-9 pointer-events-none"
        style:left={paper.selected.x + "px"}
        style:top={paper.selected.y + "px"}
        style:width={paper.selected.width + "px"}
        style:height={paper.selected.height + "px"}
      ></div>
    </div>
  {:else if available}
    {#each graph.list(limit) as node (node)}
      {const entry = $derived(node.entry)}
      <button
        type="button"
        aria-pressed={node === selected}
        onclick={() => select(node)}
        class="{node === preview
          ? 'bg-base-300'
          : ''} w-full text-left flex items-center justify-between gap-2 p-3 border-b border-line aria-pressed:bg-(--accent-tint)"
        style:padding-left={Math.min(node.depth, 5) * 14 + "px"}
      >
        <span class="min-w-0 flex flex-col gap-1">
          <span class="max-w-full truncate font-mono font-semibold">
            {entry.ref.label}
          </span>
          <span class="flex items-center gap-1 max-w-full text-muted text-xs">
            {#if node.status}
              {const cause = $derived(node.status === "blocker")}
              <Icon
                icon={builtin(
                  cause ? "triangle-exclamation-point" : "circle-dashed",
                )}
                class="size-3.5 shrink-0 text-warning-ink"
              />
              <span class="sr-only">{cause ? "Blocker" : "Incomplete"}</span>
            {/if}
            {#each node.traits as { icon, text, spoken, tone }, i (i)}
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
          {#if node.warning}<span class="text-warning-ink">
              {node.warning}
            </span>{/if}
        </span>
        <span class="font-mono text-muted text-right wrap-anywhere">
          {keyWithinRoot(entry.from)} → {keyWithinRoot(entry.to)}
        </span>
      </button>
    {/each}
  {/if}
</section>
