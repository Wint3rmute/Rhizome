<script lang="ts">
  import type { Snippet } from "svelte";
  import { MediaQuery, SvelteMap } from "svelte/reactivity";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import ListCard from "../../../../../components/ListCard.svelte";
  import StatusBadge from "../../../../../components/StatusBadge.svelte";
  import Pane from "../../../../../components/modular_ui/Pane.svelte";
  import Splitter from "../../../../../components/modular_ui/Splitter.svelte";
  import { createPaneLayout } from "../../../../../components/modular_ui/paneLayout";
  import {
    SIDE_PANEL_WIDTH_FRACTION,
    viewportCap,
  } from "../../../../../components/modular_ui/viewport";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import { connectionRefKey } from "../../../../../modelView";
  import type { Entry } from "./breakdown";
  import { connectionHref } from "./connectionLink";

  let {
    projectId,
    index,
    selected,
    listOnly = false,
    ready = true,
    failed = false,
    children,
  }: {
    projectId: string;
    index: Entry[];
    selected: Entry | undefined;
    listOnly?: boolean;
    ready?: boolean;
    failed?: boolean;
    children: Snippet;
  } = $props();

  const panes = createPaneLayout({ key: "rhizome-connections-layout:v1" });
  let layout = $state(panes.read());
  $effect(() => {
    panes.write(layout);
  });
  // A phone opens on the list, but a deep link opens on the diagram.
  // Leave the desktop width and hide preference intact when switching.
  const phone = new MediaQuery("width < 48rem");
  const selectedKey = $derived(selected && connectionRefKey(selected.ref));
  let mobileList = $derived(!selectedKey && listOnly);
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
      Math.min(
        layout.leftWidth + dx,
        viewportCap(SIDE_PANEL_WIDTH_FRACTION, "width"),
      ),
    );
  }

  let query = $state("");
  let list: HTMLDivElement;
  const rows = $derived.by(() => {
    const counts = new SvelteMap<string, number>();
    for (const entry of index)
      counts.set(entry.ref.label, (counts.get(entry.ref.label) ?? 0) + 1);
    // Keep definitions available, after their placed instances.
    return index
      .map((entry) => {
        const { ref, from, to, from_port, to_port, protocol, full_name } =
          entry;
        const ends = `${keyWithinRoot(from)}/${from_port} → ${keyWithinRoot(to)}/${to_port}`;
        const text = [
          ref.scopePath + "/" + ref.label,
          full_name,
          from + "/" + from_port,
          to + "/" + to_port,
          protocol,
        ]
          .join(" ")
          .toLowerCase();
        return { entry, ends, text, scoped: counts.get(ref.label) !== 1 };
      })
      .sort(
        (a, b) =>
          Number(a.entry.definition) - Number(b.entry.definition) ||
          a.entry.ref.label.localeCompare(b.entry.ref.label) ||
          a.entry.ref.scopePath.localeCompare(b.entry.ref.scopePath),
      );
  });
  const needle = $derived(query.trim().toLowerCase());
  const shown = $derived(rows.filter((row) => row.text.includes(needle)));
  $effect(() => {
    if (selectedKey && !hidden)
      list
        .querySelector('[aria-current="page"]')
        ?.scrollIntoView({ block: "nearest" });
  });
</script>

<div class="flex flex-1 min-w-0 min-h-0 w-full h-full overflow-hidden">
  <Pane
    scope="connections"
    title="Connections"
    side="left"
    width={layout.leftWidth}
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
    value={layout.leftWidth}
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
