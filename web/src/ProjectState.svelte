<script module lang="ts">
  // Shared, app-wide "which project is active" state — a module-only file
  // (no markup), following the same pattern as ThemeState.svelte/
  // KeyboardState.svelte. Any component can import and read the active
  // project's id/metadata without prop-drilling (e.g. Navbar, to build
  // project-scoped links and show the workspace project's name).
  //
  // This deliberately only tracks the active project's *metadata*
  // (Project, from vfs/types.ts — the workspace container), not its node
  // list: pages that need the project's files (editor/views/overview)
  // fetch those directly from `projectStore` themselves, so a page's own
  // edits are never at risk of being shadowed by a stale cache living here.
  import { openProjectFs } from "./vfs/fs";
  import { reportVfsSizeBytes } from "./vfs/metrics";
  import { DEFAULT_STORAGE_KEY } from "./vfs/vfsStore";
  import { InMemoryProjectStore } from "./vfs/vfsStore";
  import { LocalStorageProjectStore } from "./vfs/vfsStore";
  import { ServerProjectStore } from "./vfs/serverStore";
  import { DeferredProjectStore } from "./vfs/deferredStore";
  import { EmbedProjectStore, embedProjectIdOf } from "./vfs/embedStore";
  import { EmbedLinksClient, shareTokenFromHash } from "./embeds/embeds";
  import { currentInstance, getInstance, isServerInstance } from "./instance";
  import {
    ensureAccount,
    hasAccounts,
    noteChange,
  } from "./account/accountState.svelte";
  import { getSafeStorage } from "./safeStorage";
  import { get_empty_project } from "./rhizome_wasm_wrapper";
  import { netActivity, trackedFetch } from "./netActivity";
  import { liveStatus } from "./liveStatus";
  import { withTimeout } from "./requestTimeout";
  import { toastState } from "./ToastState.svelte";
  import { projectLock } from "./collab/projectLock.svelte";
  import type { CreateProjectOptions, ProjectStore } from "./vfs/store";
  import type { Project } from "./vfs/types";

  // Where the projects live follows the instance (see ./instance.ts): on a
  // rhizome server (folder or database mode) they go through its per-project
  // API, one project at a time; without one (browser-only mode, the default) they
  // stay in this browser's localStorage.
  //
  // Probing one key (rather than evaluating `globalThis.localStorage`)
  // detects blocked third-party storage: cross-site iframes with storage
  // denied throw on any localStorage touch, which used to crash module init
  // and left embeds (e.g. the book's `/book-example` iframes) rendering only
  // their empty background. Without persistence the app falls back to memory:
  // fully working, just not surviving reloads.
  async function createDefaultStore(): Promise<ProjectStore> {
    if (isServerInstance(await getInstance())) {
      // An embed opened through an embed link reads only what the link
      // shows, with its token (see ./vfs/embedStore.ts).
      const shared = await sharedEmbedStore();
      if (shared !== null) return shared;
      const store = new ServerProjectStore("/", {
        onPersisted: (bytes) => {
          reportVfsSizeBytes(bytes);
          // The first save makes a visitor's guest account (database mode).
          noteChange();
        },
        onSave: (projectId) => {
          projectLock.beginSave(projectId);
          return (version) => projectLock.endSave(projectId, version);
        },
        onRemoteMerged: (projectId) => projectLock.noteRemoteChange(projectId),
        onConflict: (_, paths) => {
          toastState.show(
            `Changed elsewhere before your edit was saved, so your edit was dropped: ${paths.join(", ")}`,
            "warning",
          );
        },
        onRejected: (draft) => {
          // Imported when needed: it imports this module.
          const save = async () =>
            (await import("./components/projectActions")).saveRejectedDraft(
              draft,
            );
          toastState.show(
            `“${draft.project.name}” is gone from ${draft.project.id}, so your unsaved edits could not be saved there`,
            "warning",
            undefined,
            { label: "Save as a new project", run: save },
          );
        },
        onUnsaved: (projectId, unsaved) => {
          netActivity.setUnsaved(projectId, unsaved);
        },
        fetch: withTimeout(trackedFetch),
        // Database mode creates projects in the account's namespace.
        ...(hasAccounts() && {
          namespace: async () => (await ensureAccount()).handle,
        }),
      });
      // Another tab's save names its files: the reload fetches only those.
      projectLock.onRemoteSave = (projectId, save) => {
        store.noteSaved(projectId, save);
      };
      // The server is back: save what it missed right away.
      let live = false;
      liveStatus.subscribe(() => {
        const open = liveStatus.snapshot().state === "open";
        if (open && !live) void store.retryUnsaved();
        live = open;
      });
      return store;
    }
    // Null when third-party storage is blocked: evaluating
    // `globalThis.localStorage` itself would throw and crash module init.
    const storage = getSafeStorage();
    if (storage === null) return new InMemoryProjectStore();
    return new LocalStorageProjectStore(
      storage,
      DEFAULT_STORAGE_KEY,
      undefined,
      reportVfsSizeBytes,
    );
  }
  // The store of an embed opened through an embed link, once built.
  let embedStore = $state<EmbedProjectStore | null>(null);

  /**
   * The read-only store of an embed page whose URL carries an embed link's
   * token (`…/embed/<view>#share=rhz_share_…`), or null for every other
   * page. A link that does not work gives an empty store with the reason.
   */
  async function sharedEmbedStore(): Promise<EmbedProjectStore | null> {
    if (typeof location === "undefined") return null;
    const projectId = embedProjectIdOf(location.pathname);
    const token = shareTokenFromHash(location.hash);
    if (projectId === null || token === null) return null;
    const client = new EmbedLinksClient({
      fetch: withTimeout(trackedFetch),
    });
    const store = await client.view(token).then(
      (view) => new EmbedProjectStore(projectId, view),
      (error: unknown) =>
        new EmbedProjectStore(
          projectId,
          null,
          error instanceof Error ? error.message : null,
        ),
    );
    embedStore = store;
    return store;
  }

  /**
   * The embed link store when this page is an embed opened through an
   * embed link: what it shows, or why it does not work.
   */
  export function getEmbedStore(): EmbedProjectStore | null {
    return embedStore;
  }

  // Every persisted mutation reports its byte size to Sentry (see
  // ./vfs/metrics.ts), so the Metrics explorer shows how the stored data
  // grows — wired here, the one place the production store is built, because
  // size reporting is a browser-only concern the stores themselves stay free
  // of. The store is built on first use, once the instance is known.
  export const projectStore: ProjectStore = new DeferredProjectStore(
    createDefaultStore,
  );

  /**
   * The rhizome-server origin (`/`, the page's own), or null in browser-only
   * mode. The root layout detects the instance before any page renders.
   */
  export function getServerBaseUrl(): string | null {
    return isServerInstance(currentInstance()) ? "/" : null;
  }

  let currentProjectId = $state<string | null>(null);
  let currentProject = $state<Project | null>(null);

  export function getCurrentProjectId(): string | null {
    return currentProjectId;
  }

  export function getCurrentProject(): Project | null {
    return currentProject;
  }

  // Loads `id`'s metadata into the shared reactive state. `currentProject`
  // ends up `null` if no project with that id exists (e.g. a stale/bad
  // URL) — callers (see routes/projects/[namespace]/[project]/+layout.svelte)
  // are expected to show a "not found" fallback in that case rather than
  // rendering project-scoped content.
  export async function setCurrentProject(id: string): Promise<void> {
    currentProjectId = id;
    const projects = await projectStore.listProjects();
    const found = projects.find((p) => p.id === id) ?? null;
    // A stale async call (e.g. rapid navigation between two projects)
    // could resolve after a newer one already changed `currentProjectId`
    // — guard against overwriting the newer result with the older one.
    if (currentProjectId === id) currentProject = found;
  }

  // Drops the active project (e.g. when leaving all project routes) so
  // project-scoped UI — navbar links, badges, the tour button flow — never
  // acts on a stale id. Switching projects (A → B) keeps the layout alive
  // and re-sets state via the effect above, so this only fires on real exit.
  export function clearCurrentProject(): void {
    currentProjectId = null;
    currentProject = null;
  }

  // Re-reads the active project's metadata (e.g. after a rename elsewhere)
  // without changing which project is active.
  export async function refreshCurrentProject(): Promise<void> {
    if (currentProjectId !== null) await setCurrentProject(currentProjectId);
  }

  // Creates a project and seeds it with a single root-level model file —
  // the interim "one editable file per project" convention until Task 58
  // adds a real file-tree UI. Kept here rather than duplicated at each call
  // site (the /projects page's "new project" and "new from example"
  // actions). Also seeds the empty folders (`docs/`) alongside the model
  // file (a `Wanted::Dir` entry persists in the VFS, no `.gitkeep` needed —
  // the server rejects hidden entries with 400). The file name and folders
  // come from the rhizome-core empty-project seed, the same layout the MCP
  // `create_project` tool writes.
  //
  // Rejects when the name's slug is taken or unusable (see vfs/slug) — callers
  // in the UI are expected to surface that rather than let it escape.
  export async function createProjectWithMainFile(
    name: string,
    content: string,
    options?: CreateProjectOptions,
  ): Promise<Project> {
    const project = await projectStore.createProject(name, options);
    const fs = openProjectFs(projectStore, project.id);
    const seed = get_empty_project();
    await fs.writeFiles([
      { path: seed.main_file, content },
      ...seed.dirs.map((path) => ({ path })),
    ]);
    return project;
  }

  // Populates a project's virtual filesystem with a list of relative files.
  // Automatically creates parent directories as needed. Diagram files (e.g.
  // "views/main.hcl") live at the project root under `views/`.
  export async function populateProjectFiles(
    fs: ReturnType<typeof openProjectFs>,
    files: Array<{ path: string; content?: string }>,
  ): Promise<void> {
    await fs.writeFiles(files);
  }

  // Creates a project and writes all supplied files into its virtual filesystem.
  export async function createProjectWithFiles(
    name: string,
    files: Array<{ path: string; content?: string }>,
    options?: CreateProjectOptions,
  ): Promise<Project> {
    const project = await projectStore.createProject(name, options);
    const fs = openProjectFs(projectStore, project.id);
    try {
      await populateProjectFiles(fs, files);
    } catch (error) {
      // Release the newly claimed name so the user can retry the import.
      await projectStore.abandonProject(project.id);
      throw error;
    }
    return project;
  }
</script>
