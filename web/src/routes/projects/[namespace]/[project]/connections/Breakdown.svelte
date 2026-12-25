<script lang="ts">
  import { declaration_blocks } from "rhizome";
  import Icon from "../../../../../components/Icon.svelte";
  import TabBar from "../../../../../components/TabBar.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import { connectionRefKey } from "../../../../../modelView";
  import {
    ancestry,
    pathOf,
    type Breakdown,
    type Occurrence,
  } from "./breakdown";
  import { codeHref } from "./connectionLink";
  import RealizationDiagram from "./RealizationDiagram.svelte";
  import HopDetails from "./HopDetails.svelte";

  let {
    projectId,
    graph,
    source,
  }: { projectId: string; graph: Breakdown; source: string } = $props();
  const root = $derived(graph.root.entry);
  // The diagram glides from one connection to the next, so this component
  // stays when the connection changes. What was chosen for the last one goes:
  // these start over then, and only then, not when the model is recompiled.
  const connection = $derived(connectionRefKey(root.ref));
  function perConnection<T>(initial: T): T {
    void connection;
    return initial;
  }
  const tabs = ["Details", "HCL", "Checks"] as const;
  let tab = $derived(perConnection<(typeof tabs)[number]>("Details"));
  // A recompile replaces every occurrence. Keep the path, since a shared
  // hop can occur on either branch and arena indices can change.
  let choice = $derived(perConnection<string[] | null>(null));
  let layers = $derived(perConnection<number | null>(null));
  let page: HTMLElement;
  let inspector: HTMLElement;
  $effect.pre(() => {
    void connection;
    for (const pane of [page, inspector]) pane?.scrollTo(0, 0);
  });
  const limit = $derived(Math.min(layers ?? graph.depth, graph.depth));
  const selected = $derived.by(() => {
    if (!choice) return graph.blockers[0] ?? graph.root;
    let node = graph.root;
    for (const key of choice) {
      const child = node.children.find(
        (c) => connectionRefKey(c.entry.ref) === key,
      );
      if (!child) break;
      node = child;
    }
    return node;
  });
  const trail = $derived(ancestry(selected));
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
    choice = ancestry(node)
      .slice(1)
      .map((n) => connectionRefKey(n.entry.ref));
  }
  function select(node: Occurrence) {
    remember(node);
    if (node.depth > limit) layers = node.depth;
    if (tab === "Checks") tab = "Details";
  }
  function changeLimit(value: number) {
    layers = value === graph.depth ? null : value;
    remember(trail[value - 1] ?? selected);
  }
</script>

<div
  bind:this={page}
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
      <span
        class="flex items-center gap-1 font-medium {root.complete
          ? 'text-success-ink'
          : 'text-warning-ink'}"
      >
        <Icon
          icon={builtin(root.complete ? "circle-check" : "circle-dashed")}
          class="size-3.5"
        />
        {root.complete ? "Complete" : "Incomplete"}
      </span>
    </div>
    <div
      class="flex items-center gap-2 min-w-0 font-mono text-muted wrap-anywhere"
    >
      {@render end(root.from, root.from_port)}
      <Icon icon={builtin("arrow-right")} class="size-3.5 shrink-0" />
      {@render end(root.to, root.to_port)}
    </div>
    {#if graph.depth > 1}
      <select
        aria-label="Visible layers"
        class="select select-sm w-auto shrink-0 ml-auto"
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
  </header>
  <RealizationDiagram {graph} {selected} {limit} {select} />
  <div
    class="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-2 border-y border-line text-muted"
  >
    <span class="inline-flex items-center gap-1">
      <Icon icon={builtin("arrow-down")} class="size-3.5" />Realized by
    </span>
    <span class="inline-flex items-center gap-1">
      <Icon icon={builtin("arrow-right")} class="size-3.5" />Declared direction
    </span>
    <span class="inline-flex items-center gap-1">
      <Icon icon={builtin("leaf")} class="size-3.5 text-success-ink" />Leaf
    </span>
    {#if shared}
      <span class="inline-flex items-center gap-1">
        <Icon icon={builtin("link-2")} class="size-3.5" />{shared} shared
      </span>
    {/if}
    <span class="ml-auto">
      {graph.entries.length}
      {graph.entries.length === 1 ? "connection" : "connections"} · {graph.depth}
      {graph.depth === 1 ? "layer" : "layers"}
    </span>
  </div>
  {#if graph.blockers.length}
    <section
      aria-label="Blocking connections"
      class="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2 bg-(--warning-tint) text-warning-ink border-b border-line"
    >
      <Icon icon={builtin("triangle-exclamation-point")} class="size-4" />
      <b>Blocked by</b>
      {#each graph.blockers as node (node)}
        <button
          class="link font-mono wrap-anywhere"
          type="button"
          onclick={() => {
            select(node);
            tab = "Details";
          }}
        >
          {pathOf(node.entry)}
        </button>
      {/each}
    </section>
  {/if}
  <div
    class="flex flex-wrap-reverse items-center gap-x-4 border-b border-line px-5"
  >
    <nav
      aria-label="Realization path"
      bind:this={path}
      class="flex flex-1 items-center gap-2 overflow-auto min-w-32 py-2"
    >
      {#each trail as item, i (item)}
        {#if i}<span class="text-muted">/</span>{/if}
        <button
          type="button"
          class="font-mono whitespace-nowrap hover:underline {item === selected
            ? 'font-bold'
            : 'text-muted'}"
          title={pathOf(item.entry)}
          onclick={() => select(item)}
        >
          {item.entry.ref.label}
        </button>
      {/each}
    </nav>
    <TabBar
      {tabs}
      label="Connection information"
      class="border-transparent"
      bind:active={tab}
      count={(name) => (name === "Checks" ? graph.checks.length : undefined)}
    />
  </div>
  <div bind:this={inspector} class="inspector px-5 py-4 overflow-auto">
    {#if tab === "Details"}
      <HopDetails {graph} {selected} {select} {projectId} />
    {:else if tab === "HCL"}
      <div class="grid md:grid-cols-2 gap-6">
        {@render excerpt("Connection", selected.entry.line)}
        {#if protocol}{@render excerpt("Protocol", protocol.line)}{/if}
      </div>
    {:else}
      <p class="mb-2 text-muted">
        Compiler warnings for this breakdown at the current warning level. Route
        and carrier warnings do not affect completeness.
      </p>
      {#each graph.checks as check (check)}
        <div class="flex items-baseline gap-3 border-t border-line py-2">
          <strong class="font-mono text-warning-ink">{check.code}</strong>
          <button
            class="text-left hover:underline wrap-anywhere"
            type="button"
            onclick={() => select(check.node)}
          >
            {check.message}
          </button>
          <a
            class="link ml-auto font-mono shrink-0"
            href={codeHref(projectId, check.line)}
          >
            main.hcl:{check.line}
          </a>
        </div>
      {:else}
        <p>No warnings reported for these connections.</p>
      {/each}
    {/if}
  </div>
</div>

{#snippet end(component: string, port = "")}
  <span class="@min-[600px]:truncate" title="{keyWithinRoot(component)}/{port}">
    {keyWithinRoot(component)}/{port}
  </span>
{/snippet}

{#snippet excerpt(title: string, line: number | undefined)}
  <div class="min-w-0">
    <div class="flex gap-2 items-center mb-2">
      <span class="panel-section-title">{title}</span>
      <a class="link font-mono text-muted" href={codeHref(projectId, line)}>
        main.hcl{line ? `:${line}` : ""}
      </a>
    </div>
    <pre class="font-mono p-3 bg-(--sunken) overflow-x-auto">{(line &&
        excerpts.get(line)) ||
        "Declaration unavailable"}</pre>
  </div>
{/snippet}

<style>
  .breakdown {
    min-height: 0;
    height: 100%;
  }
  .inspector {
    min-height: 10rem;
    max-height: 34vh;
    flex-shrink: 0;
  }
  @media (max-width: 599px) {
    .inspector {
      min-height: 12rem;
    }
  }
  @media (min-width: 768px) and (max-height: 820px) {
    header {
      padding-block: 6px;
    }
    .inspector {
      min-height: 7rem;
      max-height: 17vh;
      padding-block: 8px;
    }
  }
</style>
