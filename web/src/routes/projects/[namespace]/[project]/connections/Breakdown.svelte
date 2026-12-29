<script lang="ts">
  import { SvelteMap } from "svelte/reactivity";
  import { declaration_blocks } from "rhizome";
  import DiagnosticRow from "../../../../../components/DiagnosticRow.svelte";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import IconButton from "../../../../../components/IconButton.svelte";
  import Markdown from "../../../../../components/Markdown.svelte";
  import TabBar from "../../../../../components/TabBar.svelte";
  import Splitter from "../../../../../components/modular_ui/Splitter.svelte";
  import { createBottomPanelLayout } from "../../../../../components/modular_ui/bottomPanelLayout";
  import { builtin } from "../../../../../iconHelper";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import { connectionRefKey } from "../../../../../modelView";
  import {
    ancestry,
    pathOf,
    type Breakdown,
    type Entry,
    type Occurrence,
  } from "./breakdown";
  import BreakdownLegend from "./BreakdownLegend.svelte";
  import { codeHref } from "./connectionLink";
  import RealizationDiagram from "./RealizationDiagram.svelte";
  import ConnectionWorkspace from "./ConnectionWorkspace.svelte";
  import HopInspector from "./HopInspector.svelte";
  import type { ProjectModel } from "../../../../../ProjectModel.svelte";
  let workspace: ConnectionWorkspace;
  let preview = $state.raw<Occurrence>();

  let {
    query = $bindable(""),
    projectId,
    graph,
    source,
    project,
    follow,
  }: {
    query?: string;
    projectId: string;
    graph: Breakdown;
    source: string;
    project?: ProjectModel;
    follow?: (rename: import("./connectionEdits").ConnectionRename) => void;
  } = $props();
  const root = $derived(graph.root.entry);
  // The diagram glides from one connection to the next, so this component
  // stays when the connection changes. What was chosen for the last one goes:
  // these start over then, and only then, not when the model is recompiled.
  // A rename keeps the same logical selection while the old and new
  // compilations refer to it by different scoped labels.
  const aliases = new SvelteMap<string, string>();
  function identity(node: Occurrence) {
    const key = connectionRefKey(node.entry.ref);
    return aliases.get(key) ?? key;
  }
  const connection = $derived(identity(graph.root));
  function perConnection<T>(initial: T): T {
    void connection;
    return initial;
  }
  const tabs = ["HCL", "Checks"] as const;
  let tab = $derived(perConnection<(typeof tabs)[number]>("Checks"));
  // A recompile replaces every occurrence. Keep the path, since a shared
  // hop can occur on either branch and arena indices can change.
  let choice = $derived(perConnection<string[] | null>(null));
  let layers = $derived(perConnection<number | null>(null));
  const panelId = $props.id();
  let page: HTMLElement;
  let inspector: HTMLElement;
  $effect.pre(() => {
    void connection;
    for (const pane of [page, inspector]) pane?.scrollTo(0, 0);
  });
  // The details dock below the diagram at a height of the reader's choosing,
  // or shrink to their header. They never take more than half of the page.
  const MIN_HEIGHT = 80;
  const MAX_HEIGHT = 800;
  const panel = createBottomPanelLayout({
    key: "rhizome-breakdown-layout:v1",
    defaults: { height: 200, expanded: true },
    minHeight: MIN_HEIGHT,
    maxHeight: MAX_HEIGHT,
  });
  let dock = $state(panel.read());
  $effect(() => {
    panel.write(dock);
  });
  let room = $state(0);
  const ceiling = $derived(
    room ? Math.max(MIN_HEIGHT, Math.round(room / 2)) : MAX_HEIGHT,
  );
  const height = $derived(Math.min(dock.height, ceiling));
  const limit = $derived(Math.min(layers ?? graph.depth, graph.depth));
  const selected = $derived.by(() => {
    if (!choice) return graph.blockers[0] ?? graph.root;
    let node = graph.root;
    for (const key of choice) {
      const child = node.children.find((c) => identity(c) === key);
      if (!child) break;
      node = child;
    }
    return node;
  });
  const trail = $derived(ancestry(selected));
  const selection = $derived(JSON.stringify(trail.map(identity)));
  // The selected hop ends the path. Show that end when the path is too long.
  let path: HTMLElement;
  $effect(() => {
    if (trail.length) path.scrollLeft = path.scrollWidth;
  });
  const shared = $derived(
    graph.entries.filter((n) => n.copies.length > 1).length,
  );
  const excerpts = $derived(declaration_blocks(source) as Map<number, string>);
  const protocol = $derived(graph.protocols.get(selected.entry.protocol ?? ""));

  function remember(node: Occurrence) {
    choice = ancestry(node).slice(1).map(identity);
  }
  function select(node: Occurrence) {
    reveal(node);
    workspace.inspect();
  }
  /** Selects a hop and leaves the open tab as it is. */
  function reveal(node: Occurrence) {
    remember(node);
    if (node.depth > limit) layers = node.depth;
  }
  function changeLimit(value: number) {
    layers = value === graph.depth ? null : value;
    remember(trail[value - 1] ?? selected);
  }
  // Pin the initial blocker too. Resolving it must not jump to the next one.
  $effect(() => {
    if (!choice) remember(selected);
  });
  export function renamed(before: string, after: string) {
    aliases.set(after, aliases.get(before) ?? before);
  }
</script>

<ConnectionWorkspace
  bind:query
  bind:this={workspace}
  {projectId}
  index={graph.index}
  selected={root}
>
  {#snippet right()}
    <HopInspector
      {selection}
      {projectId}
      {graph}
      {selected}
      {select}
      renamed={(rename) => follow?.(rename)}
      {project}
      onpreview={(node) => (preview = node)}
      onopen={() => workspace.closeDrawer()}
    />
  {/snippet}

  <div
    bind:this={page}
    bind:clientHeight={room}
    class="breakdown @container flex flex-col flex-1 min-w-0 overflow-auto text-xs bg-(--surface)"
    data-testid="connection-breakdown"
  >
    <!-- With room for the diagram this is one line, as tall as the select that a
       connection with a single layer does not have. The diagram then starts at
       the same height for all of them. -->
    <header
      class="flex flex-wrap @min-[600px]:flex-nowrap gap-x-5 gap-y-2 items-center border-b border-line px-5 py-3"
    >
      <div
        class="flex flex-wrap gap-2 items-center min-w-0 @min-[600px]:shrink-0 @min-[600px]:max-w-3/4 @min-[600px]:min-h-7"
      >
        <Icon icon={builtin("network")} class="size-4 text-muted" />
        <h1 class="font-mono text-sm wrap-anywhere">
          <span class="text-muted">{root.ref.scopePath} /</span>
          <b>{root.ref.label}</b>
        </h1>
        {@render status(root)}
      </div>
      <div
        class="hidden @min-[780px]:flex items-center gap-2 min-w-0 font-mono text-muted wrap-anywhere"
      >
        {@render end(root.from, root.from_port)}
        <Icon icon={builtin("arrow-right")} class="size-3.5 shrink-0" />
        {@render end(root.to, root.to_port)}
      </div>
      <div class="flex items-center gap-2 shrink-0 ml-auto">
        {#if graph.entries.length > 1}
          <span class="hidden @min-[900px]:inline mr-1 text-muted tabular-nums">
            {graph.entries.length} connections{shared
              ? ` · ${String(shared)} shared`
              : ""}
          </span>
        {/if}
        <BreakdownLegend />
        {#if graph.depth > 1}
          <select
            aria-label="Visible layers"
            class="select select-sm w-auto shrink-0"
            value={limit}
            onchange={(e) => changeLimit(Number(e.currentTarget.value))}
          >
            {#each Array(graph.depth) as _, i (i)}
              <option value={i + 1}>
                {i + 1 === graph.depth
                  ? `All ${graph.depth} layers`
                  : i === 0
                    ? "Root only"
                    : `First ${i + 1} layers`}
              </option>
            {/each}
          </select>
        {/if}
      </div>
    </header>
    <RealizationDiagram
      root={connection}
      {selection}
      preview={preview && graph.hops.get(preview.id) === preview
        ? preview
        : undefined}
      {graph}
      {selected}
      {limit}
      {select}
    />
    <Splitter
      testid="breakdown-splitter"
      orientation="vertical"
      panelName="details"
      value={height}
      min={MIN_HEIGHT}
      max={Math.min(ceiling, MAX_HEIGHT)}
      responsive={false}
      hidden={!dock.expanded}
      onresize={(dy) =>
        (dock = panel.resize(dock, Math.min(height - dy, ceiling)))}
    />
    <!-- One line for what is selected and what to show of it. A phone has no room
       for both, so there the tabs come first and the path below them. -->
    <div
      class="flex shrink-0 flex-wrap-reverse @min-[600px]:flex-nowrap items-center gap-x-4 border-b border-line px-5 {dock.expanded
        ? ''
        : 'border-t'}"
    >
      <div class="flex flex-1 basis-full items-center gap-3 min-w-0 h-9">
        <nav
          aria-label="Realization path"
          bind:this={path}
          class="flex items-center gap-2 overflow-x-auto min-w-0"
        >
          {#each trail as item, i (item)}
            {#if i}<span class="text-muted" aria-hidden="true">/</span>{/if}
            <button
              type="button"
              class="font-mono whitespace-nowrap hover:underline {item ===
              selected
                ? 'font-bold'
                : 'text-muted'}"
              aria-current={item === selected ? "true" : undefined}
              title={pathOf(item.entry)}
              onclick={() => reveal(item)}
            >
              {item.entry.ref.label}
            </button>
          {/each}
        </nav>
        {@render status(selected.entry)}
        {#if selected.warning}
          <span
            class="flex shrink-0 items-center gap-1 font-medium text-warning-ink"
          >
            <Icon
              icon={builtin("triangle-exclamation-point")}
              class="size-3.5"
            />
            {selected.warning}
          </span>
        {/if}
      </div>
      <div class="flex shrink-0 items-center gap-4 w-full @min-[600px]:w-auto">
        <!-- A tab also opens the details when they are hidden. -->
        <TabBar
          {tabs}
          label="Connection information"
          class="h-9 border-transparent [&>.tab]:h-full"
          bind:active={
            () => tab,
            (chosen) => {
              tab = chosen;
              dock = panel.expand(dock);
            }
          }
          count={(name) =>
            name === "Checks" ? graph.checks.length || undefined : undefined}
        />
        <IconButton
          icon={builtin(dock.expanded ? "chevron-down" : "chevron-up")}
          label={dock.expanded ? "Hide details" : "Show details"}
          size="md"
          class="ml-auto"
          aria-expanded={dock.expanded}
          aria-controls={panelId}
          onclick={() =>
            (dock = dock.expanded ? panel.collapse(dock) : panel.expand(dock))}
        />
      </div>
    </div>
    <div
      id={panelId}
      bind:this={inspector}
      class="shrink-0 overflow-auto"
      style:height="{height}px"
      style:display={dock.expanded ? "" : "none"}
      data-testid="breakdown-details"
    >
      {#if graph.blockers.length}
        <section
          aria-label="Blocking connections"
          class="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2 text-sm bg-(--warning-tint) text-warning-ink"
        >
          <Icon icon={builtin("triangle-exclamation-point")} class="size-4" />
          <b>Blocked by</b>
          {#each graph.blockers as node (node)}
            <button
              class="wrap-anywhere {node === selected ? 'font-bold' : 'link'}"
              type="button"
              aria-current={node === selected ? "true" : undefined}
              onclick={() => reveal(node)}
            >
              <code class="inline-code">{pathOf(node.entry)}</code>
            </button>
          {/each}
        </section>
      {/if}
      <div class="px-5 py-3 text-sm">
        {#if tab === "HCL"}
          <div class="grid @min-[600px]:grid-cols-2 gap-6">
            {@render excerpt("Connection", selected.entry.line)}
            {#if protocol}{@render excerpt("Protocol", protocol.line)}{/if}
          </div>
        {:else}
          {#if !graph.checks.length}
            <EmptyHint>No warnings reported for these connections.</EmptyHint>
          {:else}
            <p class="mb-2 text-muted">
              Compiler warnings for this breakdown at the current warning level.
              Route and carrier warnings do not affect completeness.
            </p>
          {/if}
          <!-- The list stays open, to go from one warning to the next. -->
          <ul class="-mx-3">
            {#each graph.checks as check (check)}
              <DiagnosticRow
                diagnostic={check}
                location={{
                  label: `main.hcl:${String(check.line)}`,
                  href: codeHref(projectId, check.line),
                }}
                selected={check.node === selected}
                onselect={() => reveal(check.node)}
              />
            {/each}
          </ul>
        {/if}
      </div>
    </div>
  </div>
</ConnectionWorkspace>
{#snippet status({ complete }: Entry)}
  <span
    class="flex shrink-0 items-center gap-1 font-medium {complete
      ? 'text-success-ink'
      : 'text-warning-ink'}"
  >
    <Icon
      icon={builtin(complete ? "circle-check" : "circle-dashed")}
      class="size-3.5"
    />
    {complete ? "Complete" : "Incomplete"}
  </span>
{/snippet}

{#snippet end(component: string, port = "")}
  <span class="@min-[600px]:truncate" title="{keyWithinRoot(component)}/{port}">
    {keyWithinRoot(component)}/{port}
  </span>
{/snippet}

{#snippet excerpt(title: string, line: number | undefined)}
  <div class="min-w-0">
    <div class="flex gap-2 items-center mb-2">
      <span class="panel-section-title">{title}</span>
      <a
        class="link link-hover font-mono text-xs text-muted"
        href={codeHref(projectId, line)}
      >
        main.hcl{line ? `:${line}` : ""}
      </a>
    </div>
    <Markdown
      content={`~~~~hcl\n${(line && excerpts.get(line)) || "Declaration unavailable"}\n~~~~`}
    />
  </div>
{/snippet}

<style>
  .breakdown {
    min-height: 0;
    height: 100%;
  }
  @media (min-width: 768px) and (max-height: 820px) {
    header {
      padding-block: 6px;
    }
  }
</style>
