<script lang="ts">
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import { connectionRefKey } from "../../../../../modelView";
  import EmptyState from "../../../../../components/EmptyState.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { breakdown, connectionIndex, matches } from "./breakdown";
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
  const candidates = $derived(name === null ? [] : matches(index, name, scope));
  const root = $derived(candidates.length === 1 ? candidates[0] : undefined);
  const graph = $derived(
    model && root && !root.isDelegation
      ? breakdown(model, index, root, project.diagnostics)
      : null,
  );
</script>

<ConnectionWorkspace
  {projectId}
  {index}
  selected={root}
  listOnly={name === null && !!model}
  ready={project.ready}
  failed={project.ready && !model}
>
  {#if graph}
    {#key connectionRefKey(graph.root.entry.ref)}
      <Breakdown
        {projectId}
        {graph}
        source={project.sources.find((s) => s.filename === "main.hcl")
          ?.content ?? ""}
      />
    {/key}
  {:else}
    <div
      class="flex flex-1 items-center justify-center min-h-0 overflow-auto py-6"
    >
      {#if !project.ready}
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
          title={index.length ? "Select a connection" : "No connections yet"}
          description={index.length
            ? "Choose a connection from the list to inspect its hops, protocols and source."
            : "Connect two ports in Modeling to see their breakdown here."}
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
  {/if}
</ConnectionWorkspace>
