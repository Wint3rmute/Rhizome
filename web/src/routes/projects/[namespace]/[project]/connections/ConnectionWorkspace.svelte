<script lang="ts">
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import ListCard from "../../../../../components/ListCard.svelte";
  import StatusBadge from "../../../../../components/StatusBadge.svelte";
  import Pane from "../../../../../components/modular_ui/Pane.svelte";
  import Splitter from "../../../../../components/modular_ui/Splitter.svelte";
  import { createPaneLayout } from "../../../../../components/modular_ui/paneLayout";
  import { fitPanes } from "../../../../../components/modular_ui/fitPanes";
  import { connectionRefKey } from "../../../../../modelView";
  import { connectionRows, type Entry } from "./breakdown";
  import { connectionHref } from "./connectionLink";

  let {
    projectId,
    index,
    selected,
    ready = true,
    failed = false,
    children,
  }: {
    projectId: string;
    index: Entry[];
    selected: Entry | undefined;
    ready?: boolean;
    failed?: boolean;
    children: Snippet;
  } = $props();

  const panes = createPaneLayout({ key: "rhizome-connections-layout:v1" });
  let layout = $state(panes.read());
  let width = $state(0);
  const fit = $derived(fitPanes(width, layout, false));
  $effect(() => {
    panes.write(layout);
  });
  // A phone opens on the diagram; the list takes its place on request, until
  // another connection opens.
  // Leave the desktop width and hide preference intact when switching.
  const phone = new MediaQuery("width < 48rem");
  const selectedKey = $derived(selected && connectionRefKey(selected.ref));
  let mobileList = $derived.by(() => {
    void selectedKey;
    return false;
  });
  const hidden = $derived(phone.current ? !mobileList : layout.leftHidden);
  function toggle(hide: boolean) {
    if (phone.current) mobileList = !hide;
    else
      layout = hide ? panes.hide(layout, "left") : panes.show(layout, "left");
  }
  function resize(dx: number) {
    layout = panes.resize(
      layout,
      "left",
      Math.min(fit.leftWidth + dx, fit.maxLeft),
    );
  }

  let query = $state("");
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
    if (selectedKey && !hidden)
      list
        .querySelector('[aria-current="page"]')
        ?.scrollIntoView({ block: "nearest" });
  });
</script>

<div
  bind:clientWidth={width}
  class="flex flex-1 min-w-0 min-h-0 w-full h-full overflow-hidden"
>
  <Pane
    scope="connections"
    title="Connections"
    side="left"
    width={fit.leftWidth}
    {hidden}
    onhide={() => toggle(true)}
    onshow={() => toggle(false)}
  >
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
                    if (phone.current) mobileList = false;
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
  </Pane>
  <Splitter
    testid="connections-splitter-left"
    panelName="connections"
    value={fit.leftWidth}
    max={fit.maxLeft}
    {hidden}
    onresize={resize}
  />
  <div
    class="flex-1 min-w-0 min-h-0 overflow-hidden bg-base-200 {phone.current &&
    mobileList
      ? 'hidden'
      : 'flex flex-col'}"
  >
    {@render children()}
  </div>
</div>
