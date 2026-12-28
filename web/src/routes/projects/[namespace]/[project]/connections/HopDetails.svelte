<script lang="ts">
  import { renderMessage } from "../../../../../components/markdownRenderer";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import { pathOf, reason, type Breakdown, type Occurrence } from "./breakdown";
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
  const blocks = $derived(selected.status === "blocker");
  // Only one use of a shared connection has the hops that realize it.
  const expanded = $derived(selected.copies[0]);
  const hops = $derived(expanded?.children ?? []);
  const offRoute = $derived(hops.filter((hop) => !hop.onRoute));
</script>

<!-- What is missing and where to fix it comes first: on a narrow screen the
     rest is out of sight. -->
<div class="grid gap-5 @min-[600px]:grid-cols-3 text-sm wrap-anywhere">
  <section class="space-y-1">
    <h2 class="panel-section-title mb-2">
      {blocks
        ? "Why incomplete"
        : entry.realized_by.length
          ? "Realized by"
          : "Realization"}
    </h2>
    {#if blocks}
      <p class="text-warning-ink">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- html is escaped by renderMessage (see markdownRenderer.ts) -->
        {@html renderMessage(reason(graph, entry))}
      </p>
      <p>
        {entry.protocol
          ? "Add a realizing connection, or mark the protocol as a leaf if this is the final layer."
          : "Give both ports the same defined protocol."}
      </p>
    {:else if protocol?.leaf}
      <p>
        <code class="inline-code">{protocol.label}</code> is a leaf. No further hops
        are required.
      </p>
    {:else if entry.blocking}
      <p class="text-warning-ink">
        First blocked by <code class="inline-code">{entry.blocking.label}</code>
      </p>
    {/if}
    {#if expanded && expanded !== selected && hops.length}
      <button class="link" type="button" onclick={() => select(expanded)}>
        Show shared realization
      </button>
    {:else}
      {#each selected.children as child (child)}
        <p>
          <button class="link" type="button" onclick={() => select(child)}>
            <code class="inline-code">{pathOf(child.entry)}</code>
          </button>
          <span
            class={child.entry.complete ? "text-muted" : "text-warning-ink"}
          >
            · {child.entry.complete ? "Complete" : "Incomplete"}
          </span>
          {#if !child.onRoute}<span class="text-warning-ink">
              · Off route
            </span>{/if}
          {#if child.compatible === false}<span class="text-warning-ink">
              · Incompatible
            </span>{/if}
        </p>
      {/each}
    {/if}
    {#if selected.copies.length > 1}
      <p class="text-muted mt-2">Shared by</p>
      {#each selected.copies as copy (copy)}
        {#if copy.parent}
          <button class="link mr-3" type="button" onclick={() => select(copy)}>
            <code class="inline-code">{pathOf(copy.parent.entry)}</code>
          </button>
        {/if}
      {/each}
    {/if}
    <p class="flex flex-wrap gap-x-4 gap-y-1 pt-1">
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
          <code class="inline-code">
            {keyWithinRoot(entry[side])}/{port?.label}
          </code>
          <span class="text-muted">
            · {#if port?.protocol}<code class="inline-code">
                {port.protocol}
              </code>{:else}No protocol{/if}{port?.roleRaw
              ? " · " + port.role
              : ""}
          </span>
          {#if port?.inferredFrom}
            <p class="text-muted">
              Inherited from <code class="inline-code">
                {port.inferredFrom.owner}/{port.inferredFrom.port}
              </code>
            </p>
          {/if}
          {#if selected.parent && graph.keys[selected[side]] !== entry[side]}
            <p class="text-muted">
              Meets at <code class="inline-code">
                {keyWithinRoot(graph.keys[selected[side]] ?? "")}
              </code> in this route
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
        <code class="inline-code">{protocol.label}</code> · {protocol.leaf
          ? "Leaf protocol"
          : "Requires realization"}
      </p>
      <!-- With a single one, "can carry" below says the same. -->
      {#if protocol.encapsulates.some((name) => name !== payload)}
        <p class="text-muted">
          Encapsulates {#each new Set(protocol.encapsulates) as name, i (name)}{i
              ? ", "
              : ""}<code class="inline-code">{name}</code>{/each}
        </p>
      {/if}
    {:else}
      <p>No resolved protocol</p>
    {/if}
    {#if selected.parent}
      {#if selected.compatible === undefined}
        <p>Carrier check skipped because a protocol is unresolved.</p>
      {:else if !selected.compatible}
        <p class="text-warning-ink">
          <code class="inline-code">{entry.protocol}</code> cannot carry
          <code class="inline-code">{payload}</code>. Check the carrier’s
          <code class="inline-code">encapsulates</code> list.
        </p>
      {:else if entry.protocol === payload}
        <p>Both connections use <code class="inline-code">{payload}</code>.</p>
      {:else}
        <p>
          <code class="inline-code">{entry.protocol}</code> can carry
          <code class="inline-code">{payload}</code>.
        </p>
      {/if}
      {#if !selected.onRoute}
        <p class="text-warning-ink">
          No route between the ends of <code class="inline-code">
            {selected.parent.entry.ref.label}
          </code> uses this hop.
        </p>
      {/if}
    {/if}
    {#if offRoute.length && offRoute.length === hops.length}
      <p class="text-warning-ink">
        The listed hops leave a gap between <code class="inline-code">
          {keyWithinRoot(entry.from)}
        </code>
        and <code class="inline-code">{keyWithinRoot(entry.to)}</code>.
      </p>
    {:else if offRoute.length}
      <p class="text-warning-ink">
        {offRoute.length} of {hops.length} hops are off route.
      </p>
    {:else if hops.length}
      <p>
        {hops.length === 1
          ? "One hop links the endpoints."
          : "All hops lie on routes between the endpoints."}
      </p>
    {/if}
  </section>
</div>
