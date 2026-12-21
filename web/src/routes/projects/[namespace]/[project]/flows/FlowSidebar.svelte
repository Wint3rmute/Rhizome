<script lang="ts">
  // The Flows page's left pane while reading: the project's Flows with a
  // search box, inside the page's left Pane. Picking a Flow plays it at
  // once on the right. New Flow asks for a name and the first view and opens
  // it in edit mode. Each Flow's ⋯ menu copies its link or deletes it (with
  // a confirmation, and undo brings it back). Three toggles sit in a sticky
  // footer at the bottom of the pane: comment-thread pins on the played
  // views, the components' documentation popups, and Cinematic mode.
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import { toastState } from "../../../../../ToastState.svelte";
  import { copyToClipboard } from "../../../../../clipboard";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import ListCard from "../../../../../components/ListCard.svelte";
  import Tag from "../../../../../components/Tag.svelte";
  import { builtin } from "../../../../../iconHelper";
  import type { FlowDefinition } from "../../../../../rhizome_wasm_wrapper";
  import type { ThreadsUi } from "../../../../../threads/threadsUi.svelte";
  import { flowIdOfPath, isFlowSource } from "../../../../../vfs/compile";
  import { projectParams } from "../../../../../vfs/projectId";
  import DeleteFlowModal from "./DeleteFlowModal.svelte";
  import NewFlowModal from "./NewFlowModal.svelte";
  import { createFlow } from "./flowEdit";
  import { runFlowEdit } from "./flowEditing";
  import { deleteFlowFile } from "./flowSave";
  import { displayName } from "./playback";

  let {
    projectId,
    selected,
    readonly,
    views,
    search,
    threads,
    docPopups = $bindable(true),
    cinematic = $bindable(false),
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
    /** The page's comment threads: the toggle shows or hides their pins. */
    threads: ThreadsUi;
    /** Whether hovering a component shows its documentation. */
    docPopups?: boolean;
    /** Whether the played views are drawn in the cinematic tilt. */
    cinematic?: boolean;
    playHref: (flow: string) => ResolvedPathname;
    /** A new Flow was written: open it for editing. */
    onCreated: (flow: string) => void;
    onDeleted: (flow: string) => void;
  } = $props();

  const projectModel = getProjectModel();
  const moreIcon = builtin("ellipsis");

  async function copyLink(flow: FlowDefinition): Promise<void> {
    closeMenu();
    const url = new URL(playHref(flow.label), window.location.href).href;
    const copied = await copyToClipboard(url);
    toastState.show(
      copied ? "Flow link copied." : "Could not copy the Flow link.",
      copied ? "success" : "warning",
    );
  }

  /** DaisyUI's focus dropdown closes once nothing inside it has focus. */
  function closeMenu(): void {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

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

  let shownBroken = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    return projectModel.brokenFlows.filter((broken) =>
      broken.id.toLowerCase().includes(needle),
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
    // The file name is the id, so a malformed Flow file still holds its id.
    const taken = projectModel.sources
      .filter((source) => isFlowSource(source.filename))
      .map((source) => flowIdOfPath(source.filename));
    const flow = createFlow(data.name, data.view, taken);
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
      edit: deleteFlowFile,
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

<div class="flex-1 min-h-0 flex flex-col gap-3 p-3" data-testid="flow-list">
  <div class="flex items-center gap-2">
    <input
      type="search"
      class="input input-sm flex-1 min-w-0"
      placeholder="Search Flows"
      aria-label="Search Flows"
      bind:value={query}
    />
    {#if !readonly && projectModel.ready}
      <button
        type="button"
        class="btn btn-primary btn-xs shrink-0"
        onclick={() => (creating = true)}
      >
        New Flow
      </button>
    {/if}
  </div>
  <div class="flex-1 min-h-0 overflow-y-auto">
    {#if !projectModel.ready}
      <EmptyHint>Loading…</EmptyHint>
    {:else if projectModel.flows.length === 0 && projectModel.brokenFlows.length === 0}
      <EmptyHint>
        This project has no Flows yet. A Flow walks the reader through your
        views one step at a time.
      </EmptyHint>
    {:else if shown.length === 0 && shownBroken.length === 0}
      <EmptyHint>No Flow matches “{query}”.</EmptyHint>
    {:else}
      <ul class="flex flex-col gap-2">
        {#each shownBroken as broken (broken.id)}
          <li>
            <ListCard
              title={broken.id}
              subtitle="Syntax errors: fix the file in the Code page."
              href={playHref(broken.id)}
              selected={broken.id === selected}
              testid="flow-card-broken"
            >
              {#snippet badges()}
                <span class="badge badge-error badge-sm">Error</span>
              {/snippet}
            </ListCard>
          </li>
        {/each}
        {#each shown as flow (flow.label)}
          {@const steps = flow.steps?.length ?? 0}
          <li>
            <ListCard
              title={displayName(flow)}
              subtitle={summary(flow.description)}
              href={playHref(flow.label)}
              selected={flow.label === selected}
              testid="flow-card"
            >
              {#snippet badges()}
                <Tag tone="quiet">{steps} {steps === 1 ? "step" : "steps"}</Tag>
              {/snippet}
              {#snippet actions()}
                <div class="dropdown dropdown-end">
                  <div
                    tabindex="0"
                    role="button"
                    class="btn btn-ghost btn-xs btn-square"
                    aria-label="More for {displayName(flow)}"
                    title="More"
                  >
                    <Icon icon={moreIcon} class="h-4 w-4" />
                  </div>
                  <ul
                    tabindex="-1"
                    class="dropdown-content menu menu-sm z-20 w-40"
                    data-testid="flow-menu"
                  >
                    <li>
                      <button type="button" onclick={() => void copyLink(flow)}>
                        Copy link
                      </button>
                    </li>
                    {#if !readonly}
                      <li>
                        <button
                          type="button"
                          class="text-error"
                          onclick={() => {
                            closeMenu();
                            deleting = flow;
                          }}
                        >
                          Delete
                        </button>
                      </li>
                    {/if}
                  </ul>
                </div>
              {/snippet}
            </ListCard>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  <div
    class="shrink-0 flex flex-col gap-1 border-t border-base-300 bg-base-100 -mx-3 -mb-3 px-3 py-2"
    data-testid="flow-toggles"
  >
    {#if threads.available}
      <label class="label text-sm gap-2 cursor-pointer">
        <input
          type="checkbox"
          class="toggle toggle-sm"
          data-testid="flow-threads-toggle"
          bind:checked={
            () => threads.visible,
            (visible) => {
              if (visible) threads.visible = true;
              else threads.hidePins();
            }
          }
        />
        Show comment threads
      </label>
    {/if}
    <label class="label text-sm gap-2 cursor-pointer">
      <input
        type="checkbox"
        class="toggle toggle-sm"
        data-testid="flow-docs-toggle"
        bind:checked={docPopups}
      />
      Show documentation popups
    </label>
    <label class="label text-sm gap-2 cursor-pointer">
      <input
        type="checkbox"
        class="toggle toggle-sm"
        data-testid="flow-cinematic-toggle"
        bind:checked={cinematic}
      />
      Cinematic mode
    </label>
  </div>
</div>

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
