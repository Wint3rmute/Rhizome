<script lang="ts">
  // Project commands and file targets need the model from the project layout.
  import { projectParams, projectSubpage } from "../vfs/projectId";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { page } from "$app/state";
  import PaletteHost from "./PaletteHost.svelte";
  import type { PaletteItem } from "../components/palette/commandPalette";
  import { getProjectModel } from "../ProjectModel.svelte";
  import { cycleTheme } from "../ThemeState.svelte";
  import type { Dirent } from "../vfs/fs";
  import { exportProject } from "../components/projectActions";
  import { actionItems } from "./actionItems";
  import { requestThreadsSidebarToggle } from "./threadsSidebarRequest.svelte";
  import { toggleCinematic } from "../CinematicState.svelte";
  import { connectionItems } from "./connectionItems";
  import { connectionIndex } from "../routes/projects/[namespace]/[project]/connections/breakdown";
  import { connectionHref } from "../routes/projects/[namespace]/[project]/connections/connectionLink";
  import { commandItems, projectsListItem } from "./commandItems";
  import { requestDiagnosticsPanelToggle } from "./diagnosticsPanelRequest.svelte";
  import { editorTargetFor, fileItems, fileTargetFor } from "./fileSwitcher";
  import { inventoryEntities, inventoryItems } from "./inventoryItems";
  import { paletteScopeForPath } from "./paletteScope";
  import { hasAccounts } from "../account/accountState.svelte";
  import { requestShortcutsHelp } from "./shortcutsHelpRequest.svelte";
  import { WORKSPACE_PAGES } from "./workspacePages";

  // `pathname` defaults to the live route and is never passed by the app. It
  // exists because what the palette offers depends on which page you are on,
  // and a story is not on one: without this the scoped sections (diagrams on
  // Modeling, entities on Inventory, …) would be unreachable outside a browser
  // driving real routes. Same kind of seam as Navbar's `isOpen`.
  let {
    projectId,
    pathname = page.url.pathname,
  }: { projectId: string; pathname?: string } = $props();

  let entries = $state<Dirent[]>([]);

  // The compiled model is shared with the status bar and the pages (see
  // ProjectModel.svelte) — the palette reads its raw payload for the Inventory
  // section, so the two can never disagree about what a definition is.
  const projectModel = getProjectModel();

  // Which page you are on decides what is worth offering — the diagrams on
  // Modeling, every file on Code, and on Inventory and Connections the model's
  // own definitions or connections with no files at all. Re-read on every navigation rather than captured at
  // mount, because the host outlives every page inside it.
  let scope = $derived(paletteScopeForPath(pathname));
  // Whether the page is Code. A file row's destination depends on it (see
  // openFile), so it is read off the pathname the same way scope is.
  let onCodePage = $derived(projectSubpage(pathname) === "code");
  // The app-wide cinematic switch is offered where diagrams are shown.
  let onModelingPage = $derived(projectSubpage(pathname) === "modeling");
  let onDiagramPage = $derived(
    ["overview", "modeling", "inventory", "flows"].includes(
      projectSubpage(pathname) ?? "",
    ),
  );

  const FILES_GROUP = "Files";
  const VIEWS_GROUP = "Views";
  const FLOWS_GROUP = "Flows";

  // Commands first, then actions, then the page's files, then (on
  // Inventory and Connections) its entities or connections. That is the order of the questions the palette
  // answers — "where can I go?", "what can I do?", "where is that file?",
  // "where is that thing?" — and it means Enter on an untouched palette does
  // the most common thing rather than opening whichever row happens to sort
  // first.
  let items = $derived([
    ...commandItems((pageId) => {
      const target = WORKSPACE_PAGES.find((page) => page.id === pageId);
      if (target !== undefined) void goto(target.href(projectId));
    }),
    projectsListItem(() => {
      void goto(resolve("/projects"));
    }),
    ...actionItems({
      onOpenSettings: () => void goto(resolve("/settings")),
      onShowShortcuts: () => requestShortcutsHelp(),
      onCycleTheme: () => cycleTheme(),
      onToggleDiagnostics: () => requestDiagnosticsPanelToggle(),
      onExportProject: () => void exportProject(projectId),
      onToggleThreadsSidebar:
        onModelingPage && hasAccounts()
          ? () => requestThreadsSidebarToggle(projectId)
          : undefined,
      onToggleCinematic: onDiagramPage ? () => toggleCinematic() : undefined,
    }),
    ...fileItems(entries, scope).map<PaletteItem>((item) => ({
      ...item,
      action: () => openFile(item.label),
      // Named for what is actually listed, since on Modeling that
      // is diagrams and nothing else. The `none` scope produces no rows at
      // all, so there is no heading to name there.
      group:
        scope.files === "views"
          ? VIEWS_GROUP
          : scope.files === "flows"
            ? FLOWS_GROUP
            : FILES_GROUP,
    })),
    ...(scope.inventory && projectModel.raw !== undefined
      ? inventoryItems(inventoryEntities(projectModel.raw), (label) => {
          void goto(
            resolve("/projects/[namespace]/[project]/inventory/[...label]", {
              ...projectParams(projectId),
              label,
            }),
          );
        })
      : []),
    ...(scope.connections && projectModel.model !== undefined
      ? connectionItems(
          connectionIndex(projectModel.model),
          (ref, scoped) => void goto(connectionHref(projectId, ref, scoped)),
        )
      : []),
  ]);

  // Read on every open so newly created files appear immediately.
  async function loadFiles(): Promise<void> {
    try {
      const fs = projectModel.fs;
      entries =
        scope.files === "none" || fs === null
          ? []
          : await fs.readdir(".", { recursive: true });
    } catch {
      // An unreadable project still opens its palette; an empty list is a
      // truthful answer and beats a dialog that never appears.
      entries = [];
    }
  }

  function openFile(path: string): void {
    // A file row is just a path. Where it lands depends on the page: on Code
    // every file is text, so every row opens in the editor; elsewhere a view
    // opens on the canvas.
    const target = onCodePage ? editorTargetFor(path) : fileTargetFor(path);
    if (target.kind === "view") {
      void goto(
        resolve("/projects/[namespace]/[project]/modeling/[...view]", {
          ...projectParams(projectId),
          view: target.view,
        }),
      );
      return;
    }
    if (target.kind === "flow") {
      void goto(
        resolve("/projects/[namespace]/[project]/flows/[flow]/play/[[step]]", {
          ...projectParams(projectId),
          flow: target.flow,
        }),
      );
      return;
    }
    // The code page reads the file to open off `?file=` and falls back to the
    // first .hcl when the param names nothing it has.
    void goto(
      `${resolve("/projects/[namespace]/[project]/code", projectParams(projectId))}?file=${encodeURIComponent(
        target.path,
      )}` as ResolvedPathname,
    );
  }
</script>

<PaletteHost
  {projectId}
  {items}
  title="Go to"
  placeholder="Search files and commands…"
  emptyMessage="No matching files or commands"
  onopen={loadFiles}
/>
