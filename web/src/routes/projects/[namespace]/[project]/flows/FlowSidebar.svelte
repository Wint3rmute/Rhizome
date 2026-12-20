<script lang="ts">
  // The Flows page's left pane while reading: the project's Flows with a
  // search box. Picking a Flow plays it at once on the right. New Flow asks
  // for a name and the first view and opens it in edit mode; each Flow can
  // be deleted (with a confirmation, and undo brings it back).
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import type { FlowDefinition } from "../../../../../rhizome_wasm_wrapper";
  import { projectParams } from "../../../../../vfs/projectId";
  import DeleteFlowModal from "./DeleteFlowModal.svelte";
  import NewFlowModal from "./NewFlowModal.svelte";
  import { createFlow } from "./flowEdit";
  import { runFlowEdit } from "./flowEditing";
  import { displayName } from "./playback";

  let {
    projectId,
    selected,
    readonly,
    views,
    search,
    playHref,
    onCreated,
    onDeleted,
  }: {
    projectId: string;
    /** The Flow on the right, if any. */
    selected: string | undefined;
    readonly: boolean;
    /** View labels for New Flow's first-view picker. */
    views: readonly string[];
    /** Query kept on links (a pinned revision), with `?`. */
    search: string;
    playHref: (flow: string) => ResolvedPathname;
    /** A new Flow was written: open it for editing. */
    onCreated: (flow: string) => void;
    onDeleted: (flow: string) => void;
  } = $props();

  const projectModel = getProjectModel();

  let query = $state("");
  let shown = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return projectModel.flows;
    return projectModel.flows.filter((flow) =>
      [flow.label, flow.full_name ?? "", flow.description ?? ""].some((text) =>
        text.toLowerCase().includes(needle),
      ),
    );
  });

  let modelingHref = $derived(
    `${resolve("/projects/[namespace]/[project]/modeling/[...view]", {
      ...projectParams(projectId),
      view: "",
    })}${search}` as ResolvedPathname,
  );

  let creating = $state(false);

  async function create(data: { name: string; view: string }): Promise<void> {
    // Labels name files, so a malformed Flow file still holds its label.
    const taken = projectModel.sources
      .map((source) => /^flows\/(.+)\.hcl$/.exec(source.filename)?.[1])
      .filter((label): label is string => label !== undefined);
    const flow = createFlow(data.name, data.view, [
      ...taken,
      ...projectModel.flows.map((candidate) => candidate.label),
    ]);
    creating = false;
    const applied = await runFlowEdit(projectId, projectModel, {
      label: `create Flow ${flow.label}`,
      flow: flow.label,
      edit: (current) => (current === null ? flow : undefined),
    });
    if (applied) onCreated(flow.label);
  }

  let deleting = $state<FlowDefinition | null>(null);

  async function remove(flow: FlowDefinition): Promise<void> {
    deleting = null;
    const applied = await runFlowEdit(projectId, projectModel, {
      label: `delete Flow ${flow.label}`,
      flow: flow.label,
      edit: () => null,
    });
    if (applied) onDeleted(flow.label);
  }

  /** The first line of a Markdown description, as plain-ish text. */
  function summary(text: string | undefined): string {
    return (
      (text ?? "")
        .split("\n")[0]
        ?.replace(/[*_`#>]/g, "")
        .trim() ?? ""
    );
  }
</script>

<aside
  class="w-80 shrink-0 bg-base-100 border-r border-base-300 flex flex-col min-h-0"
  aria-label="Flows"
  data-testid="flow-list"
>
  <div class="p-4 flex flex-col gap-3 border-b border-base-300">
    <div class="flex items-center justify-between gap-2">
      <h1 class="text-xl font-semibold">Flows</h1>
      {#if !readonly && projectModel.ready}
        <button
          type="button"
          class="btn btn-primary btn-sm"
          onclick={() => (creating = true)}
        >
          New Flow
        </button>
      {/if}
    </div>
    <input
      type="search"
      class="input input-sm w-full"
      placeholder="Search Flows"
      aria-label="Search Flows"
      bind:value={query}
    />
  </div>
  <div class="flex-1 min-h-0 overflow-y-auto p-2">
    {#if !projectModel.ready}
      <EmptyHint>Loading…</EmptyHint>
    {:else if projectModel.flows.length === 0}
      <EmptyHint>
        This project has no Flows yet. A Flow walks the reader through your
        views one step at a time.
      </EmptyHint>
    {:else if shown.length === 0}
      <EmptyHint>No Flow matches “{query}”.</EmptyHint>
    {:else}
      <ul class="menu w-full p-0 gap-1">
        {#each shown as flow (flow.label)}
          <li class="flex-row items-start">
            <a
              href={playHref(flow.label)}
              class="flex-1 min-w-0 flex-col items-start gap-0.5"
              class:menu-active={flow.label === selected}
              aria-current={flow.label === selected ? "page" : undefined}
            >
              <span class="font-medium">{displayName(flow)}</span>
              {#if summary(flow.description) !== ""}
                <span class="text-xs text-base-content/60 line-clamp-2">
                  {summary(flow.description)}
                </span>
              {/if}
              <span class="text-xs text-base-content/50">
                {flow.steps?.length ?? 0}
                {(flow.steps?.length ?? 0) === 1 ? "step" : "steps"}
              </span>
            </a>
            {#if !readonly}
              <button
                type="button"
                class="btn btn-ghost btn-xs text-error w-auto self-center"
                aria-label="Delete {displayName(flow)}"
                onclick={() => (deleting = flow)}
              >
                Delete
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</aside>

<NewFlowModal
  open={creating}
  {views}
  {modelingHref}
  oncreate={(data) => void create(data)}
  onclose={() => (creating = false)}
/>

<DeleteFlowModal
  open={deleting !== null}
  name={deleting ? displayName(deleting) : ""}
  steps={deleting?.steps?.length ?? 0}
  ondelete={() => {
    if (deleting) void remove(deleting);
  }}
  onclose={() => (deleting = null)}
/>
