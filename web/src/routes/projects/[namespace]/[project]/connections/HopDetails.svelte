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
    onopen,
  }: {
    graph: Breakdown;
    selected: Occurrence;
    select: (node: Occurrence) => void;
    projectId: string;
    onopen: () => void;
  } = $props();

  const entry = $derived(selected.entry);
  const payload = $derived(selected.parent?.entry.protocol);

  const blocks = $derived(selected.status === "blocker");
  // Only one use of a shared connection has the hops that realize it.
  const expanded = $derived(selected.copies[0]);
  const hops = $derived(expanded?.children ?? []);
  const offRoute = $derived(hops.filter((hop) => !hop.onRoute));
</script>

<!-- What is missing and where to fix it comes first: on a narrow screen the
     rest is out of sight. -->
<div class="space-y-2 text-xs wrap-anywhere">
  <section class="space-y-1">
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
    {/if}
    {#if expanded && expanded !== selected && hops.length}
      <button class="link" type="button" onclick={() => select(expanded)}>
        Show shared realization
      </button>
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
        <a
          class="link"
          onclick={onopen}
          href={connectionHref(projectId, entry.ref)}
        >
          Open as root
        </a>
      {/if}
    </p>
  </section>
  {#each ["from", "to"] as const as side (side)}
    {const port = $derived(graph.endpoint(entry, side))}
    {const junction = $derived(graph.keys[selected[side]])}
    {#if !port?.protocol || port.inferredFrom || (selected.parent && junction && junction !== entry[side])}
      <p class="text-muted">
        <code class="inline-code">
          {keyWithinRoot(entry[side])}/{port?.label}
        </code>
        {#if !port?.protocol}· No protocol{/if}
        {#if port?.inferredFrom}
          · Inherited from <code class="inline-code">
            {port.inferredFrom.owner}/{port.inferredFrom.port}
          </code>
        {/if}
        {#if selected.parent && junction && junction !== entry[side]}
          · Meets at <code class="inline-code">{keyWithinRoot(junction)}</code> in
          this route
        {/if}
      </p>
    {/if}
  {/each}
  <section class="space-y-1">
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
