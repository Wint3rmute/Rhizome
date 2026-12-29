<script lang="ts">
  import type { Snippet } from "svelte";

  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import ListCard from "../../../../../components/ListCard.svelte";
  import StatusBadge from "../../../../../components/StatusBadge.svelte";
  import PaneWorkspace from "../../../../../components/modular_ui/PaneWorkspace.svelte";
  import { createPaneLayout } from "../../../../../components/modular_ui/paneLayout";
  import { connectionRows, type Entry } from "./breakdown";
  import { connectionHref } from "./connectionLink";

  let {
    query = $bindable(""),
    projectId,
    index,
    selected,
    ready = true,
    failed = false,
    children,
    right: inspector,
  }: {
    query?: string;
    projectId: string;
    index: Entry[];
    selected: Entry | undefined;
    ready?: boolean;
    failed?: boolean;
    children: Snippet;
    right?: Snippet;
  } = $props();

  const panes = createPaneLayout({ key: "rhizome-connections-layout:v1" });
  let workspace: PaneWorkspace;
  export function inspect() {
    workspace.inspect(true);
  }
  export function closeDrawer() {
    workspace.closeDrawer();
  }
  let list: HTMLDivElement;
  const rows = $derived(
    connectionRows(index).map((row) => {
      const { ref, from, to, from_port, to_port, protocol, full_name } =
        row.entry;
      const text = [
        ref.scopePath + "/" + ref.label,
        full_name,
        from + "/" + from_port,
        to + "/" + to_port,
        protocol,
      ]
        .join(" ")
        .toLowerCase();
      return { ...row, text };
    }),
  );
  const needle = $derived(query.trim().toLowerCase());
  const shown = $derived(rows.filter((row) => row.text.includes(needle)));
  $effect(() => {
    if (selected && list)
      list
        .querySelector('[aria-current="page"]')
        ?.scrollIntoView({ block: "nearest" });
  });
</script>

<PaneWorkspace
  bind:this={workspace}
  scope="connections"
  store={panes}
  leftTitle="Connections"
  rightTitle={inspector ? "Inspector" : undefined}
  minCenter={600}
>
  {#snippet left()}
    <div class="flex-1 min-h-0 flex flex-col gap-3 p-3">
      <input
        type="search"
        class="input input-sm w-full shrink-0"
        placeholder="Search connections"
        aria-label="Search connections"
        bind:value={query}
      />
      <div bind:this={list} class="flex-1 min-h-0 overflow-y-auto">
        {#if !ready}
          <EmptyHint>Loading…</EmptyHint>
        {:else if failed}
          <EmptyHint>The model could not be compiled.</EmptyHint>
        {:else if !index.length}
          <EmptyHint>This project has no connections yet.</EmptyHint>
        {:else if !shown.length}
          <EmptyHint>No connection matches “{query}”.</EmptyHint>
        {:else}
          <ul class="flex flex-col gap-2">
            {#each shown as { entry, ends, scoped } (entry.id)}
              <li
                title={entry.ref.scopePath +
                  "/" +
                  entry.ref.label +
                  " · " +
                  ends}
              >
                <ListCard
                  title={entry.ref.label}
                  mono
                  subtitle={ends}
                  href={connectionHref(projectId, entry.ref, scoped)}
                  onclick={() => {
                    workspace.closeDrawer();
                  }}
                  selected={entry === selected}
                  testid="connection-card"
                >
                  {#snippet badges()}
                    {#if entry.isDelegation}
                      <StatusBadge size="xs" quiet status="neutral">
                        Delegation
                      </StatusBadge>
                    {:else}
                      <StatusBadge
                        size="xs"
                        quiet
                        status={entry.complete ? "success" : "warning"}
                      >
                        {entry.complete ? "Complete" : "Incomplete"}
                      </StatusBadge>
                    {/if}
                    <span class="basis-full text-xs text-muted wrap-anywhere">
                      {entry.definition ? "Definition · " : ""}{entry.ref
                        .scopePath}{entry.protocol
                        ? " · " + entry.protocol
                        : ""}
                    </span>
                  {/snippet}
                </ListCard>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>
  {/snippet}
  {#snippet right()}
    {@render inspector?.()}
  {/snippet}
  <div class="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden bg-base-200">
    {@render children()}
  </div>
</PaneWorkspace>
