<script lang="ts">
  import {
    handleShortcut,
    isTypingTarget,
  } from "../../../../../shortcuts/registry";
  import { projectLock } from "../../../../../collab/projectLock.svelte";
  import { connectionRefKey } from "../../../../../modelView";
  import { editConnection, type ConnectionRename } from "./connectionEdits";
  import { goto } from "$app/navigation";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import EmptyState from "../../../../../components/EmptyState.svelte";
  import { builtin } from "../../../../../iconHelper";
  import {
    breakdown,
    connectionIndex,
    connectionRows,
    matches,
  } from "./breakdown";
  import { codeHref, connectionHref } from "./connectionLink";
  import Breakdown from "./Breakdown.svelte";
  import ConnectionWorkspace from "./ConnectionWorkspace.svelte";
  let {
    projectId,
    name,
    scope = null,
  }: {
    projectId: string;
    name: string | null;
    scope?: string | null;
  } = $props();
  const project = getProjectModel();
  const model = $derived(project.model);
  const index = $derived(model ? connectionIndex(model) : []);
  // The model and URL change separately. Resolve the same declaration
  // under either name until the navigation has caught up with the model.
  let pendingRoot = $state.raw<ConnectionRename>();
  const candidates = $derived.by(() => {
    if (name === null) return [];
    if (
      pendingRoot &&
      name === pendingRoot.before.label &&
      (scope === null || scope === pendingRoot.before.scopePath)
    ) {
      const { after } = pendingRoot;
      const renamed = matches(index, after.label, after.scopePath);
      if (renamed.length) return renamed;
    }
    return matches(index, name, scope);
  });
  const root = $derived(candidates.length === 1 ? candidates[0] : undefined);
  const graph = $derived(
    model && root && !root.isDelegation
      ? breakdown(model, index, root, project.diagnostics)
      : null,
  );
  // Entering the page opens the first connection of the list that has a
  // breakdown, or else the first of any kind. It replaces `/connections` in
  // the browser's history, so Back leaves the page.
  const first = $derived.by(() => {
    if (name !== null) return undefined;
    const rows = connectionRows(index);
    return rows.find((row) => !row.entry.isDelegation) ?? rows[0];
  });
  $effect(() => {
    if (!project.ready || !first) return;
    void goto(connectionHref(projectId, first.entry.ref, first.scoped), {
      replace: true,
    });
  });
  let query = $state("");
  let view = $state<Breakdown>();
  function follow(rename: ConnectionRename) {
    const before = connectionRefKey(rename.before);
    view?.renamed(before, connectionRefKey(rename.after));
    if (root && connectionRefKey(root.ref) === before) pendingRoot = rename;
  }
  $effect(() => {
    if (!pendingRoot) return;
    if (
      name !== pendingRoot.before.label ||
      (scope !== null && scope !== pendingRoot.before.scopePath)
    ) {
      pendingRoot = undefined;
    } else if (
      root &&
      connectionRefKey(root.ref) === connectionRefKey(pendingRoot.after)
    ) {
      void goto(connectionHref(projectId, root.ref), { replaceState: true });
    }
  });
  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    handleShortcut(
      event,
      "connections",
      {
        // Selects have no native undo stack. Keep native undo for text edits.
        typing:
          !(event.target instanceof HTMLSelectElement) &&
          isTypingTarget(event.target),
        dialogOpen: !!document.querySelector("dialog[open],.modal-open"),
        readonly: projectLock.readonly,
        selection: { nodes: 0, notes: 0, primaryNode: false },
      },
      {
        "connections.undo": () =>
          void editConnection(projectId, project, "undo", follow),
        "connections.redo": () =>
          void editConnection(projectId, project, "redo", follow),
      },
    );
  }
</script>

<svelte:window onkeydown={keydown} />

{#if graph}
  <Breakdown
    bind:query
    bind:this={view}
    {follow}
    {project}
    {projectId}
    {graph}
    source={project.sources.find((s) => s.filename === "main.hcl")?.content ??
      ""}
  />
{:else}
  <ConnectionWorkspace
    bind:query
    {projectId}
    {index}
    selected={root}
    ready={project.ready}
    failed={project.ready && !model}
  >
    <div
      class="flex flex-1 items-center justify-center min-h-0 overflow-auto py-6"
    >
      {#if !project.ready || first}
        <span class="loading loading-spinner" aria-label="Loading project"
        ></span>
      {:else if !model}
        <EmptyState
          icon={builtin("triangle-exclamation-point")}
          tone="error"
          title="Cannot build this breakdown"
          description="Fix the model errors in Code to resolve the connections."
        >
          {#each project.errors as error (error)}
            <a
              class="link text-xs wrap-anywhere"
              href={codeHref(projectId, error.line, error.file)}
            >
              {error.code} · {error.message}
            </a>
          {:else}
            <a class="btn btn-sm" href={codeHref(projectId)}>Open Code</a>
          {/each}
        </EmptyState>
      {:else if name === null}
        <EmptyState
          icon={builtin("network")}
          title="No connections yet"
          description="Connect two ports in Modeling to see their breakdown here."
        />
      {:else if candidates.length > 1}
        <EmptyState
          icon={builtin("network")}
          title="Choose a connection"
          description={`More than one scope contains “${name}”.`}
        >
          {#each candidates as entry (entry.id)}
            <a
              class="btn btn-sm h-auto py-2 font-mono wrap-anywhere"
              href={connectionHref(projectId, entry.ref)}
            >
              {entry.ref.scopePath}/{entry.ref.label}
            </a>
          {/each}
        </EmptyState>
      {:else if root?.isDelegation}
        <EmptyState
          icon={builtin("link-2")}
          title="Port delegation"
          description={`“${name}” delegates a port inside its component. Delegations cannot have realizing connections.`}
        >
          <a class="btn btn-sm" href={codeHref(projectId, root.line)}>
            View declaration
          </a>
        </EmptyState>
      {:else}
        <EmptyState
          icon={builtin("link-2-off")}
          title="Connection not found"
          description={`No connection named “${name}” exists in ${scope ?? "this project"}.`}
        >
          {#if scope && matches(index, name, null).length}
            {#each matches(index, name, null) as entry (entry.id)}
              <a
                class="link font-mono text-sm"
                href={connectionHref(projectId, entry.ref)}
              >
                {entry.ref.scopePath}/{name}
              </a>
            {/each}
          {:else}
            <a class="btn btn-sm" href={codeHref(projectId)}>Open Code</a>
          {/if}
        </EmptyState>
      {/if}
    </div>
  </ConnectionWorkspace>
{/if}
