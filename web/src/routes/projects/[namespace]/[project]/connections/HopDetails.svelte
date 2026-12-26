<script lang="ts">
  import { keyWithinRoot } from "../../../../../modelKeys";
  import {
    blocker,
    pathOf,
    reason,
    type Breakdown,
    type Occurrence,
  } from "./breakdown";
  import { codeHref, connectionHref } from "./connectionLink";
  let {
    graph,
    selected,
    select,
    projectId,
  }: {
    graph: Breakdown;
    selected: Occurrence;
    select: (node: Occurrence) => void;
    projectId: string;
  } = $props();

  const entry = $derived(selected.entry);
  const payload = $derived(selected.parent?.entry.protocol);
  const protocol = $derived(graph.protocols.get(entry.protocol ?? ""));
  const offRoute = $derived(selected.route.hops.filter((h) => !h.on_route));
  const expanded = $derived(selected.copies[0]);
</script>

<!-- What is missing and where to fix it comes first: on a narrow screen the
     rest is out of sight. -->
<div class="grid gap-5 @min-[600px]:grid-cols-3 wrap-anywhere">
  <section class="space-y-1">
    <h2 class="panel-section-title mb-2">
      {blocker(entry)
        ? "Why incomplete"
        : entry.realized_by.length
          ? "Realized by"
          : "Realization"}
    </h2>
    {#if blocker(entry)}
      <p class="text-warning-ink">{reason(graph, entry)}</p>
      <p>
        {entry.protocol
          ? "Add a realizing connection, or mark the protocol as a leaf if this is the final layer."
          : "Give both ports the same defined protocol."}
      </p>
    {:else if protocol?.leaf}
      <p>{protocol.label} is a leaf. No further hops are required.</p>
    {:else if entry.blocking}
      <p class="text-warning-ink">
        First blocked by <span class="font-mono">{entry.blocking.label}</span>
      </p>
    {/if}
    {#if expanded && expanded !== selected && expanded.children.length}
      <button class="link" type="button" onclick={() => select(expanded)}>
        Show shared realization
      </button>
    {:else}
      {#each selected.children as child (child)}
        <button
          class="block text-left hover:underline"
          type="button"
          onclick={() => select(child)}
        >
          <span class="font-mono">{pathOf(child.entry)}</span>
          <span
            class={child.entry.complete ? "text-muted" : "text-warning-ink"}
          >
            · {child.entry.complete ? "Complete" : "Incomplete"}
          </span>
          {#if !child.hop?.on_route}<span class="text-warning-ink">
              · Off route
            </span>{/if}
          {#if child.hop?.compatible === false}<span class="text-warning-ink">
              · Incompatible
            </span>{/if}
        </button>
      {/each}
    {/if}
    {#if selected.copies.length > 1}
      <p class="text-muted mt-2">Shared by</p>
      {#each selected.copies as copy (copy)}
        {#if copy.parent}
          <button
            class="link mr-3 font-mono"
            type="button"
            onclick={() => select(copy)}
          >
            {pathOf(copy.parent.entry)}
          </button>
        {/if}
      {/each}
    {/if}
    <p class="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-(--accent)">
      <a class="link" href={codeHref(projectId, entry.line)}>Open in Code</a>
      {#if selected.parent}
        <a class="link" href={connectionHref(projectId, entry.ref)}>
          Open its own breakdown
        </a>
      {/if}
    </p>
  </section>
  <section>
    <h2 class="panel-section-title mb-2">Declared endpoints</h2>
    {#each ["from", "to"] as const as side (side)}
      {const port = $derived(graph.endpoint(entry, side))}
      <div class="flex gap-2 mb-1.5">
        <span class="w-9 shrink-0 text-muted capitalize">{side}</span>
        <div>
          <span class="font-mono">
            {keyWithinRoot(entry[side])}/<b>{port?.label}</b>
          </span>
          <span class="text-muted">
            · {port?.protocol || "No protocol"}{port?.roleRaw
              ? " · " + port.role
              : ""}
          </span>
          {#if port?.inferredFrom}
            <p class="text-muted">
              Inherited from <span class="font-mono">
                {port.inferredFrom.owner}/{port.inferredFrom.port}
              </span>
            </p>
          {/if}
          {#if selected.hop && graph.keys[selected.hop[side]] !== entry[side]}
            <p class="text-muted">
              Meets at {keyWithinRoot(graph.keys[selected.hop[side]] ?? "")} in this
              route
            </p>
          {/if}
        </div>
      </div>
    {/each}
    {#if entry.full_name && entry.full_name !== entry.ref.label}<p
        class="text-muted"
      >
        {entry.full_name}
      </p>{/if}
  </section>
  <section class="space-y-1">
    <h2 class="panel-section-title mb-2">Protocol &amp; route</h2>
    {#if protocol}
      <p>
        <b class="font-mono">{protocol.label}</b> · {protocol.leaf
          ? "Leaf protocol"
          : "Requires realization"}
      </p>
      <!-- With a single one, "can carry" below says the same. -->
      {#if protocol.encapsulates.some((name) => name !== payload)}
        <p class="text-muted">
          Encapsulates <span class="font-mono">
            {protocol.encapsulates.join(", ")}
          </span>
        </p>
      {/if}
    {:else}
      <p>No resolved protocol</p>
    {/if}
    {#if selected.hop}
      {#if selected.hop.compatible === undefined}
        <p>Carrier check skipped because a protocol is unresolved.</p>
      {:else if !selected.hop.compatible}
        <p class="text-warning-ink">
          {entry.protocol} cannot carry {payload}. Check the carrier’s
          encapsulates list.
        </p>
      {:else if entry.protocol === payload}
        <p>Both connections use {payload}.</p>
      {:else}
        <p>{entry.protocol} can carry {payload}.</p>
      {/if}
      {#if !selected.hop.on_route}
        <p class="text-warning-ink">
          No route between the ends of {selected.parent?.entry.ref.label} uses this
          hop.
        </p>
      {/if}
    {/if}
    {#if offRoute.length === selected.route.hops.length && offRoute.length}
      <p class="text-warning-ink">
        The listed hops leave a gap between {keyWithinRoot(entry.from)} and {keyWithinRoot(
          entry.to,
        )}.
      </p>
    {:else if offRoute.length}
      <p class="text-warning-ink">
        {offRoute.length} of {selected.route.hops.length} hops are off route.
      </p>
    {:else if selected.route.hops.length}
      <p>
        {selected.route.hops.length === 1
          ? "One hop links the endpoints."
          : "All hops lie on routes between the endpoints."}
      </p>
    {/if}
  </section>
</div>
