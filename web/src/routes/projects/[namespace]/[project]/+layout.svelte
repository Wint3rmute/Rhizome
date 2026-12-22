<script lang="ts">
  import LoadFailed from "../../../../components/LoadFailed.svelte";
  import EmptyState from "../../../../components/EmptyState.svelte";
  import { builtin } from "../../../../iconHelper";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { viewLabel } from "../../../../collab/viewLabel";
  import { onDestroy, untrack } from "svelte";
  import ProjectModelProvider from "../../../../components/ProjectModelProvider.svelte";
  import ProjectStatusBar from "../../../../components/ProjectStatusBar.svelte";
  import {
    clearCurrentProject,
    getCurrentProject,
    getEmbedStore,
    getServerBaseUrl,
    projectStore,
    setCurrentProject,
  } from "../../../../ProjectState.svelte";
  import { projectLock } from "../../../../collab/projectLock.svelte";
  import { trackedFetch } from "../../../../netActivity";
  import { toastState } from "../../../../ToastState.svelte";
  import ProjectTour from "../../../../tour/ProjectTour.svelte";
  import ProjectPalette from "../../../../commands/ProjectPalette.svelte";
  import {
    formatPageTitle,
    pageLabelForPath,
  } from "../../../../commands/pageTitle";
  import type { LayoutProps } from "./$types";
  import type { ResolvedPathname } from "$app/types";
  import { hasAccounts } from "../../../../account/accountState.svelte";
  import { SharingClient } from "../../../../account/sharing";
  import { movedPath } from "../../../../vfs/projectId";
  import { pinFromSearch, pinQuery } from "../../../../history/history";
  import { projectPin } from "../../../../history/pin.svelte";
  import { shareTokenFromHash } from "../../../../embeds/embeds";
  import { dropProjectHistory } from "../../../../history/projectHistory";
  import PastStateBanner from "../../../../components/history/PastStateBanner.svelte";

  let { data, children }: LayoutProps = $props();

  // Reloads the active project's metadata into the shared ProjectState
  // whenever the route's project params change (including the very first
  // load) — this is what lets Navbar (which lives outside this layout,
  // in the root +layout.svelte) know which project is active without
  // prop-drilling. The project's *compiled model* is loaded separately by the
  // ProjectModelProvider below; the two are deliberately split, because Navbar
  // needs only metadata and the pages need the model.
  let loadedId: string | null = null;
  let loading = $state(true);
  // The project could not be looked up: the server did not answer.
  let failed = $state(false);

  // Leaving all project routes unmounts this layout: drop the active
  // project so nothing (navbar links, tour flow) keeps acting on it.
  onDestroy(() => {
    // The undo history belongs to the open project.
    dropProjectHistory(data.projectId);
    clearCurrentProject();
    projectLock.stop();
    projectPin.pin = null;
    void projectStore.pin?.(data.projectId, "");
  });

  // `?revision=<n>` or `?baseline=<slug>` shows the project as it was then,
  // read-only (proposal 0007): the store reads that state, the lock turns
  // every editor read-only, and the pages mount afresh once the store reads
  // what the URL asks for.
  let pin = $derived(pinFromSearch(page.url.searchParams));
  let pinKey = $derived(pinQuery(pin));
  // The state the store reads now ("" for the newest).
  let appliedPin = $state("");

  $effect(() => {
    const id = data.projectId;
    const key = pinKey;
    const current = pin;
    // A pinned revision or baseline is read-only: nothing to undo there, and
    // the entries recorded on the newest state must not write over it later.
    if (key !== "") dropProjectHistory(id);
    untrack(() => {
      projectPin.pin = current;
    });
    void (projectStore.pin?.(id, key) ?? Promise.resolve()).then(() => {
      if (untrack(() => data.projectId === id && pinKey === key)) {
        appliedPin = key;
      }
    });
  });

  // Set once a version has been seen: losing access after that means the
  // project was taken away from this tab while open.
  let sawVersion = false;
  // Whether the project was looked up again since the server said it is not
  // there (see below).
  let reopened = false;

  $effect(() => {
    const id = data.projectId;
    if (id === loadedId) return;
    loadedId = id;
    loading = true;
    // A new project starts unseen, so the old one's access is not carried
    // over to it.
    sawVersion = false;
    reopened = false;
    void openProject(id);
    // Follow this project's live state (nothing to follow for local/memory
    // backends): the badge and every editor's read-only flag follow it.
    // An embed link's page reads only what its token shows: no lock.
    if (!shared) projectLock.start(id, getServerBaseUrl(), trackedFetch);
  });

  /** Loads the project's metadata, or goes where it lives now. */
  async function openProject(id: string): Promise<void> {
    failed = false;
    try {
      await setCurrentProject(id);
    } catch (error) {
      console.warn(`Could not look up "${id}"`, error);
      if (loadedId === id) failed = true;
      return;
    }
    // An old address (the project was renamed or moved since): follow it
    // to the same page of the project's new one.
    if (getCurrentProject() === null && hasAccounts() && !shared) {
      const target = await new SharingClient().movedTo(id).catch(() => null);
      if (target !== null && loadedId === id) {
        followMove(id, target);
        return;
      }
    }
    if (loadedId === id) loading = false;
  }

  // The app's base path, for rewriting project URLs.
  const basePath = resolve("/").replace(/\/$/, "");

  // What this tab shows, for other people's list of who is viewing.
  $effect(() => {
    const id = data.projectId;
    projectLock.setView(id, viewLabel(page.url.pathname, id, basePath));
  });

  /** Goes to the page this one is, under the project's new address. */
  function followMove(from: string, to: string): void {
    const target = movedPath(page.url.pathname, from, to, basePath);
    void goto(
      `${target}${page.url.search}${page.url.hash}` as ResolvedPathname,
      {
        replaceState: true,
      },
    );
  }

  // Renamed or moved while open: the server names the new address. Go
  // there, so saves keep landing.
  $effect(() => {
    const target = projectLock.movedTo;
    const id = data.projectId;
    if (target === null || target === id) return;
    // Untracked: the toast list and the URL must not re-run this effect.
    untrack(() => {
      projectStore.evict?.(id, target);
      toastState.show(`This project moved to ${target}`, "info");
      followMove(id, target);
    });
  });

  // Deleted elsewhere, or no longer visible to this tab after it was:
  // toast and leave for the project list. Local backends never report
  // either, so they never trigger this.
  $effect(() => {
    if (projectLock.version !== null) sawVersion = true;
    const deleted = projectLock.deleted;
    const gone = projectLock.unavailable && sawVersion;
    if (!deleted && !gone) {
      // The server does not know the project this page opened from what it
      // had cached: forget that and look the address up again.
      if (projectLock.unavailable && project !== null && !reopened) {
        reopened = true;
        untrack(() => {
          projectStore.evict?.(data.projectId);
          loading = true;
          void openProject(data.projectId);
        });
      }
      return;
    }
    sawVersion = false;
    untrack(() => {
      projectStore.evict?.(data.projectId);
      toastState.show(
        deleted
          ? "This project was deleted"
          : "You no longer have access to this project",
        "warning",
      );
      void goto(resolve("/projects"));
    });
  });

  // Diagram embeds are project-scoped, so they sit under this layout like
  // every other project route — but they are chromeless iframe surfaces, not
  // pages you navigate around in, so they drop the status bar.
  let isEmbed = $derived(page.url.pathname.includes("/embed/"));
  // An embed opened through an embed link (`#share=rhz_share_…`): its
  // store holds only what the link shows (see vfs/embedStore.ts). Read once:
  // the token does not change while the page is open.
  const shared =
    page.url.pathname.includes("/embed/") &&
    shareTokenFromHash(page.url.hash) !== null;

  let project = $derived(getCurrentProject());

  // Browser tab: "Rhizome: <project> - <page>", reactive to navigation and
  // renames. Falls back to the static <title> in app.html off project pages.
  let tabTitle = $derived(
    formatPageTitle(project?.name ?? null, pageLabelForPath(page.url.pathname)),
  );
</script>

<svelte:head>
  <title>{tabTitle}</title>
</svelte:head>

{#if failed}
  <LoadFailed
    what="this project"
    retry={() => void openProject(data.projectId)}
  />
{:else if loading || appliedPin !== pinKey}
  <div class="flex-1 flex items-center justify-center text-base-content/60">
    Loading project…
  </div>
{:else if project === null && isEmbed}
  <!-- The embed covers the navbar like the diagram would: an iframe on
       another site has nowhere to go back to. -->
  <div
    class="fixed inset-0 z-40 flex items-center justify-center bg-base-200 p-4"
  >
    <EmptyState
      icon={builtin("link-2-off")}
      title="This embed link does not work"
      description={getEmbedStore() === null
        ? "You need access to its project to see this view."
        : "It was revoked or it expired, or the view it shows is gone."}
    />
  </div>
{:else if project === null}
  <div class="flex-1 flex items-center justify-center">
    <EmptyState
      icon={builtin("folder-x")}
      title="Project not found"
      description={`No project exists with id "${data.projectId}".`}
    >
      {#snippet actions()}
        <a href={resolve("/projects")} class="btn btn-primary">
          Back to projects
        </a>
      {/snippet}
    </EmptyState>
  </div>
{:else}
  <!-- One compiled model per open project, shared by every page and by the
       status bar, so they can never describe different compiles. A past
       state is another model: the pages mount afresh for it. -->
  {#key appliedPin}
    <ProjectModelProvider projectId={data.projectId}>
      <div class="flex-1 flex flex-col min-h-0">
        {#if pin !== null && !isEmbed}
          <PastStateBanner projectId={data.projectId} {pin} />
        {/if}
        {@render children()}
        {#if !isEmbed}
          <ProjectStatusBar />
        {/if}
      </div>
      <!-- Workspace guided tour: mounted here (not per-page) so it
         survives the cross-page navigation its steps perform. -->
      <ProjectTour projectId={data.projectId} />
      <!-- Ctrl-K palette. Mounted here for the same reason,
         and skipped on embeds because those are chromeless iframe surfaces
         (the status bar above makes the same call). Mounting inside the
         project layout is also what confines the palettes to a project being
         open, with no check of its own. -->
      {#if !isEmbed}
        <ProjectPalette projectId={data.projectId} />
      {/if}
    </ProjectModelProvider>
  {/key}
{/if}
