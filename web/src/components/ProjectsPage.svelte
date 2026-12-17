<script lang="ts">
  import { dialogState } from "../DialogState.svelte";
  import EmptyState from "./EmptyState.svelte";
  import { builtin } from "../iconHelper";

  const folderIcon = builtin("folder-open");
  import ScrollingBackground from "./ScrollingBackground.svelte";
  import TipsPanel from "./TipsPanel.svelte";
  import BuildInfo from "./BuildInfo.svelte";
  import ExamplePickerModal from "./ExamplePickerModal.svelte";
  import {
    createEmptyProject,
    importProjectFromZip,
    listProjectsByRecency,
  } from "./projectActions";
  import TrashPanel from "./TrashPanel.svelte";
  import { projectStore } from "../ProjectState.svelte";
  import { currentInstance } from "../instance";
  import { toastState } from "../ToastState.svelte";
  import { TrashClient, type TrashedProject } from "../vfs/trash";
  import type { Project } from "../vfs/types";
  import ProjectList from "./ProjectList.svelte";
  import { projectSections } from "../account/projectSections";
  import { SharingClient } from "../account/sharing";
  import { getAccount, hasAccounts } from "../account/accountState.svelte";
  import type { BuildInfo as BuildInfoData } from "../buildInfo";

  // The projects list at `/projects`: listing, creation and trash.
  // The landing page lives at `/` (LandingPage.svelte) and links here; this
  // page is the list even when it is empty.
  //
  // `projects`/`loading` are an optional injection seam for Storybook (and
  // future component tests): when supplied they fully take over the
  // rendered state and the store is never read; when absent (the real app)
  // the component reads live from `projectStore`.
  interface Props {
    projects?: Project[] | null;
    // `null` (or absent) means "uncontrolled": read live from the store.
    loading?: boolean | null;
    // Which tip the Tips panel shows. `null` (or absent) means
    // "uncontrolled": a random tip per mount — the app passes nothing,
    // stories pin an index so VRT baselines stay deterministic.
    tipIndex?: number | null;
    // Build info for the footer. Absent means "uncontrolled": the BuildInfo
    // component fetches it from the server itself. Stories inject a fixture.
    buildInfo?: BuildInfoData | null;
    // The trash (database mode). `null` (or absent) means "uncontrolled":
    // read from the server when it keeps one. Stories inject a fixture.
    trash?: TrashedProject[] | null;
    // Database mode: the account's handle and its groups' handles, which
    // split the list into yours, your groups' and the rest. `undefined`
    // (absent) means "uncontrolled": read from the signed-in account.
    myHandle?: string | null;
    groupHandles?: string[];
  }

  let {
    projects = null,
    loading = null,
    tipIndex = null,
    buildInfo,
    trash = null,
    myHandle,
    groupHandles,
  }: Props = $props();

  // Only database mode keeps deleted projects: folder mode removes the
  // directory and browser-only mode the stored project.
  const hasTrash = currentInstance()?.mode === "database";
  const trashClient = new TrashClient();
  let localTrash = $state<TrashedProject[]>([]);
  let effectiveTrash = $derived(trash ?? localTrash);

  let localProjects = $state<Project[]>([]);
  let localLoading = $state(true);
  let showExampleModal = $state(false);
  let importInput = $state<HTMLInputElement | undefined>(undefined);

  let effectiveProjects = $derived(projects ?? localProjects);
  let effectiveLoading = $derived(loading ?? localLoading);

  let localGroups = $state<string[]>([]);
  let effectiveHandle = $derived(
    myHandle === undefined ? (getAccount()?.handle ?? null) : myHandle,
  );
  let sections = $derived(
    projectSections(
      effectiveProjects,
      effectiveHandle,
      groupHandles ?? localGroups,
    ),
  );

  async function refresh() {
    localProjects = await listProjectsByRecency();
    if (hasTrash) localTrash = await trashClient.list();
    if (groupHandles === undefined && hasAccounts() && getAccount() !== null) {
      localGroups = await new SharingClient()
        .groups()
        .then((groups) => groups.map((group) => group.handle))
        .catch(() => []);
    }
    localLoading = false;
  }

  /** Runs one trash request, reporting a failure as a toast, then reloads. */
  async function changeTrash(action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      toastState.show(
        error instanceof Error ? error.message : String(error),
        "error",
      );
    }
    // The restored project is back in the list: drop the cached one.
    projectStore.invalidate();
    await refresh();
  }

  async function restoreProject(project: TrashedProject) {
    await changeTrash(() => trashClient.restore(project.id));
  }

  async function onImportFile(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    input.value = "";
    if (file === undefined) return;
    await importProjectFromZip(file);
  }

  async function deleteForGood(project: TrashedProject) {
    const confirmed = await dialogState.confirm({
      title: "Delete for good",
      message: `Delete "${project.name}" and its whole history for good? This can't be undone.`,
      confirmLabel: "Delete for good",
      danger: true,
    });
    if (!confirmed) return;
    await changeTrash(() => trashClient.deleteForGood(project.id));
  }

  $effect(() => {
    // Skip the store read entirely when the caller supplied explicit
    // `projects` (Storybook): the effect stays subscribed to the prop so
    // switching between controlled/uncontrolled stays consistent.
    if (projects === null) void refresh();
  });
</script>

<div class="flex-1 w-full bg-base-100 overflow-y-auto">
  {#if effectiveLoading}
    <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <p class="text-base-content/60">Loading…</p>
    </div>
  {:else}
    <div class="relative min-h-[70vh]">
      <!-- Scrolling screenshot background fills the space around the list. -->
      <ScrollingBackground />

      <div class="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <!-- Solid card holding the projects list, same style as the landing
               hero card, sitting on top of the scrolling background. -->
        <div class="card shadow-(--shadow-overlay) min-h-[100vh]">
          <div class="card-body p-6 sm:p-8 flex flex-col grow">
            <!-- Stacks below `sm` so the actions sit under the heading
                   instead of overflowing a narrow viewport; `sm:flex-row`
                   restores the original side-by-side layout. -->
            <div
              class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6"
            >
              <h1 class="text-2xl font-semibold text-base-content">Projects</h1>
              <!-- While the list is empty its empty state offers these
                   same actions, so the header leaves them out rather than
                   showing every button twice. -->
              {#if effectiveProjects.length > 0}
                <div class="flex flex-col gap-2 sm:flex-row">
                  <button
                    class="btn btn-outline"
                    onclick={() => importInput?.click()}
                  >
                    Import project
                  </button>
                  <button
                    class="btn btn-outline"
                    onclick={() => (showExampleModal = true)}
                  >
                    New from example
                  </button>
                  <button class="btn btn-primary" onclick={createEmptyProject}>
                    New project
                  </button>
                </div>
              {/if}
            </div>

            {#if effectiveProjects.length === 0}
              <!-- The list's own empty state (the landing page is at `/`):
                   says so, and starts a project right here. -->
              <div class="flex justify-center px-6 py-12">
                <EmptyState
                  testid="projects-empty"
                  icon={folderIcon}
                  title="No projects yet"
                  description="Start a blank model, or pick an example system to learn from."
                >
                  {#snippet actions()}
                    <button
                      class="btn btn-outline"
                      onclick={() => importInput?.click()}
                    >
                      Import project
                    </button>
                    <button
                      class="btn btn-outline"
                      onclick={() => (showExampleModal = true)}
                    >
                      New from example
                    </button>
                    <button
                      class="btn btn-primary"
                      onclick={createEmptyProject}
                    >
                      New project
                    </button>
                  {/snippet}
                </EmptyState>
              </div>
            {/if}

            {#each sections as section, index (section.title)}
              {#if section.title !== null}
                <h2
                  class="text-sm font-semibold text-base-content/70 mb-2 {index >
                  0
                    ? 'mt-6'
                    : ''}"
                >
                  {section.title}
                </h2>
              {/if}
              <ProjectList projects={section.projects} />
            {/each}

            {#if effectiveTrash.length > 0}
              <TrashPanel
                projects={effectiveTrash}
                onRestore={restoreProject}
                onDeleteForGood={deleteForGood}
              />
            {/if}

            <!-- mt-auto pushes the divider + tips to the bottom of the
                   full-height card, so on short lists the panel rests at the
                   viewport bottom (where sticky then holds it during scroll)
                   instead of floating mid-card. -->
            <div class="divider mt-auto"></div>
            <TipsPanel index={tipIndex} />
            <BuildInfo {buildInfo} />
          </div>
        </div>
      </div>
    </div>
  {/if}
</div>

<input
  bind:this={importInput}
  type="file"
  accept=".zip,application/zip"
  class="hidden"
  data-testid="import-project-input"
  onchange={onImportFile}
/>
<ExamplePickerModal bind:open={showExampleModal} />
