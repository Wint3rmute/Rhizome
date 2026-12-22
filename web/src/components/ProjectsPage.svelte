<script lang="ts">
  import { dialogState } from "../DialogState.svelte";
  import PageShell from "./PageShell.svelte";
  import EmptyState from "./EmptyState.svelte";
  import LoadFailed from "./LoadFailed.svelte";
  import { builtin } from "../iconHelper";

  const folderIcon = builtin("folder-open");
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
  // The list could not be read, and there is none from before to show.
  let failed = $state(false);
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

  /** Loads the list, or shows that the server did not answer. */
  async function load() {
    failed = false;
    try {
      await refresh();
    } catch (error) {
      console.warn("Could not read the project list", error);
      failed = localLoading;
    }
  }

  async function refresh() {
    // Others create, move and delete projects too.
    await projectStore.refreshList?.();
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
    await load();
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
    if (projects === null) void load();
  });
</script>

{#if failed}
  <LoadFailed what="your projects" retry={() => void load()} />
{:else if effectiveLoading}
  <PageShell>
    <p class="text-base-content/60">Loading…</p>
  </PageShell>
{:else}
  <PageShell testid="projects-page">
    <!-- Stacks below `sm` so the actions sit under the heading
             instead of overflowing a narrow viewport; `sm:flex-row`
             restores the original side-by-side layout. -->
    <div
      class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <h1 class="text-2xl font-semibold text-base-content">Projects</h1>
      <!-- While the list is empty its empty state offers these
             same actions, so the header leaves them out rather than
             showing every button twice. -->
      {#if effectiveProjects.length > 0}
        <div class="flex flex-col gap-2 sm:flex-row">
          <button class="btn btn-ghost" onclick={() => importInput?.click()}>
            Import project
          </button>
          <button
            class="btn btn-ghost"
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
            <button class="btn btn-primary" onclick={createEmptyProject}>
              New project
            </button>
          {/snippet}
        </EmptyState>
      </div>
    {/if}

    {#each sections as section, index (section.title)}
      {#if section.title !== null}
        <h2
          class="text-sm font-semibold text-base-content/70 mb-2 {index > 0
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

    <TipsPanel index={tipIndex} />
    <BuildInfo {buildInfo} />
  </PageShell>
{/if}

<input
  bind:this={importInput}
  type="file"
  accept=".zip,application/zip"
  class="hidden"
  data-testid="import-project-input"
  onchange={onImportFile}
/>
<ExamplePickerModal bind:open={showExampleModal} />
