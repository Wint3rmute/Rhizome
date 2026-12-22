<script lang="ts">
  // Inventory Browser: lists every component *definition* (never instances)
  // in the compiled model, with a read-only preview of the definition's
  // default diagram (`views/<label>.hcl`) and a tabbed detail pane.
  //
  // Data is taken from the compiled model's raw payload (`model.to_js()`),
  // which — unlike the typed wasm wrappers — exposes children/ports/parent
  // indices needed to reconstruct definition trees and hierarchy paths.
  import { projectParams } from "../../../../../vfs/projectId";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import EmptyState from "../../../../../components/EmptyState.svelte";
  import { builtin } from "../../../../../iconHelper";
  import CheckboxField from "../../../../../components/CheckboxField.svelte";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { page } from "$app/state";
  import { untrack } from "svelte";
  import {
    handleShortcut,
    isTypingTarget,
  } from "../../../../../shortcuts/registry";
  import {
    applyModelMutation,
    type ModelMutationOp,
  } from "../../../../../history/applyMutation";
  import {
    fileTransaction,
    projectHistory,
    readFileOrNull,
    type FileChange,
  } from "../../../../../history/projectHistory";
  import type {
    ComponentPatch,
    ProtocolPatch,
    SystemPatch,
  } from "../../../../../actionLog";
  import {
    componentDataByKey,
    connectionDataList,
    type ProtocolData,
    protocolDataList,
    protocolMessages,
    protocolUsage,
  } from "../../../../../modelView";
  import { toastState } from "../../../../../ToastState.svelte";
  import {
    handleLockLost,
    projectLock,
    followVersion,
  } from "../../../../../collab/projectLock.svelte";
  import { isLockRefusal } from "../../../../../vfs/vfsStore";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import { projectStore } from "../../../../../ProjectState.svelte";
  import { PROJECT_MARKER } from "../../../../../vfs/compile";
  import { openProjectFs } from "../../../../../vfs/fs";
  import { TOUR_TARGETS } from "../../../../../tour/tourTargets";
  import DiagramViewer from "../modeling/DiagramViewer.svelte";
  import DiagramToolbar from "../modeling/DiagramToolbar.svelte";
  import { createCinematicOptions } from "../modeling/cinematicOptions.svelte";
  import CreateComponentModal from "../modeling/CreateComponentModal.svelte";
  import type { CreateComponentRequest } from "../modeling/createComponent";
  import CreateSystemModal from "../modeling/CreateSystemModal.svelte";
  import {
    emptyDiagramLayout,
    parse_views,
    VIEW_LAYOUT_DIR,
    viewWithName,
    writeDiagramLayoutFile,
  } from "../modeling/persistence";
  import {
    followedChanges,
    isRenameInfo,
    type RenameInfo,
    followRenames,
  } from "../modeling/renames";
  import CreateProtocolModal from "./CreateProtocolModal.svelte";
  import DefinitionCard from "./DefinitionCard.svelte";
  import DetailPane from "./DetailPane.svelte";
  import { nameProblem } from "../../../../../modelNames";
  import RenameConfirmModal from "./RenameConfirmModal.svelte";
  import ProtocolCard from "./ProtocolCard.svelte";
  import ProtocolDetailPane from "./ProtocolDetailPane.svelte";
  import { inventoryProtocolHref } from "./protocolLink";
  import Pane from "../../../../../components/modular_ui/Pane.svelte";
  import Splitter from "../../../../../components/modular_ui/Splitter.svelte";
  import {
    SIDE_PANEL_WIDTH_FRACTION,
    viewportCap,
  } from "../../../../../components/modular_ui/viewport";
  import { inventoryPanes } from "./panes";
  import {
    defaultViewPath,
    definitionLabelForNode,
    filterDefinitions,
    filterProtocols,
    filterSystems,
    filterWithViews,
    hasDefaultView,
    instancePathsForDefinition,
    INVENTORY_TABS,
    type InventoryDefinition,
    type InventorySystem,
    InventoryTab,
    preferredViewSystem,
    systemAsDefinition,
    definitionRenameImpact,
    protocolRenameImpact,
    type RenameRequest,
    systemRenameImpact,
    viewsBoundToSystem,
  } from "./inventory";

  let {
    projectId = null,
    requestedLabel = "",
  }: {
    projectId?: string | null;
    /** The entity named by the route path ("" = none requested). */
    requestedLabel?: string;
  } = $props();

  // ── Model state (shared with the status bar and the other pages) ───────────
  const projectModel = getProjectModel();

  // Someone else holding the project turns this page read-only: creation
  // buttons disable, and every mutation refuses up front.
  const readonly = $derived(projectLock.readonly);

  // Runs when a write is refused for a lock: reloads the model and tells
  // the user who holds the project. Definition renames run through a small
  // undo stack below; every other edit is a single already-guarded op.
  async function handleInventoryLockLost(): Promise<void> {
    await handleLockLost(() => projectModel.reload());
  }

  // Undo for renames: one `rename_component` / `rename_system` /
  // `rename_protocol` model op plus the view-file rewrites and the docs-file
  // move it caused, as a single step.
  // Other Inventory edits stay single already-guarded ops with no history.
  // The history is the project's, shared with every other page: it may step
  // back an edit made in Modeling, which only rewrites files. The model is
  // reloaded afterwards, and a rename reopens the entity under the label the
  // step leaves it with.
  const history = $derived(projectHistory(projectId ?? ""));

  async function stepHistory(direction: "undo" | "redo"): Promise<void> {
    const entry =
      direction === "undo" ? history.peekUndo() : history.peekRedo();
    if (entry === undefined) return;
    try {
      const stepped =
        direction === "undo" ? await history.undo() : await history.redo();
      if (!stepped) return;
    } catch (error) {
      if (!isLockRefusal(error)) throw error;
      history.clear();
      await handleInventoryLockLost();
      return;
    }
    await projectModel.reload();
    const info = entry.info;
    if (isRenameInfo(info)) {
      const label = direction === "undo" ? info.from : info.to;
      if (info.entity === "protocol") selectProtocol(label);
      else selectLabel(label);
    }
  }

  const undoRename = (): Promise<void> => stepHistory("undo");
  const redoRename = (): Promise<void> => stepHistory("redo");

  // Ctrl/Cmd+Z / Y (registry: inventory.undo / inventory.redo). Typing in
  // a field keeps its own undo (text); history undo fires only from the
  // canvas/chrome around it — the registry's typing guard, same as Modeling.
  function handleRenameKeydown(event: KeyboardEvent): void {
    handleShortcut(
      event,
      "inventory",
      {
        typing: isTypingTarget(event.target),
        dialogOpen: false,
        // A refused write is handled by undo/redo themselves (lock lost).
        readonly: false,
        selection: { nodes: 0, notes: 0, primaryNode: false },
      },
      {
        "inventory.undo": () => void undoRename(),
        "inventory.redo": () => void redoRename(),
      },
    );
  }

  // The version this page has applied. Null seeds on mount and on project
  // switch (never reloads); the follower effect advances it only when it
  // actually reloads, so a busy skip retries on the next poll.
  let appliedVersion: string | null = $state(null);
  let lastFollowerProjectId: string | null | undefined = undefined;
  let model = $derived(projectModel.model);
  let raw = $derived(projectModel.raw);
  // Whether the model has been read (or found unreadable) — see `modelReady`
  // under the URL section below, which waits for this before resolving the URL.
  let modelReady = $derived(projectModel.ready);
  let comps = $derived(raw?.components ?? []);
  let rawPorts = $derived(raw?.ports ?? []);

  // ── Definitions extracted from the compiled model ──────────────────────────
  // `raw.definitions` holds the arena indices of the top-level reusable
  // definitions (retained even with zero instances). Instances are never
  // listed — only these definition subtrees.
  let definitions = $derived.by<InventoryDefinition[]>(() => {
    const list: InventoryDefinition[] = [];
    for (const cid of raw?.definitions ?? []) {
      const build = (index: number): InventoryDefinition => {
        const c = comps[index];
        if (!c) {
          return {
            label: `#${index}`,
            full_name: "",
            tags: [],
            level: 1,
            leaf: false,
            children: [],
            ports: [],
          };
        }
        return {
          label: c.label,
          full_name: c.full_name ?? "",
          tags: c.tags ?? [],
          level: c.level ?? 1,
          leaf: c.leaf ?? false,
          icon: c.icon,
          color: c.color,
          border: c.border,
          font: c.font,
          children: (c.children ?? []).map((child: number) => build(child)),
          ports: (c.ports ?? []).map((pid: number) => {
            const p = rawPorts[pid];
            const terminal =
              typeof p?.inferred_from === "number"
                ? rawPorts[p.inferred_from]
                : undefined;
            const terminalOwner =
              typeof terminal?.owner === "number"
                ? comps[terminal.owner]?.label
                : undefined;
            return {
              label: p?.label ?? `#${pid}`,
              protocol: p?.protocol ?? "",
              role: p?.role ?? "peer",
              external: p?.external ?? false,
              required: p?.required ?? true,
              full_name: p?.full_name ?? "",
              ...(p?.inferred === true ? { inferred: true as const } : {}),
              ...(terminal?.label !== undefined
                ? {
                    inferredFrom: {
                      port: terminal.label,
                      owner: terminalOwner ?? `#${terminal.owner ?? "?"}`,
                    },
                  }
                : {}),
            };
          }),
        };
      };
      list.push(build(cid));
    }
    return list;
  });

  // ── Sidebar state ───────────────────────────────────────────────────────────
  let activeTab = $state<InventoryTab>(InventoryTab.Systems);
  let query = $state("");
  let selectedLabel = $state<string | null>(null);
  // The open protocol while the Protocols tab shows. Mirrored in the URL's
  // query string, see the protocol section below.
  let selectedProtocol = $state<string | null>(null);

  // ── Modular workspace layout ────────────────────────────────────────────────
  // Panel widths + hidden flags in one serializable store, persisted across
  // reloads. Resizes clamp via the store; hide/restore preserve widths so a
  // restored panel comes back exactly as it was.
  let layout = $state(inventoryPanes.read());

  // Minimal toolbar state for the diagram preview (same subset as explore:
  // only "Zoom to Fill" and the "Grid" on/off swap). Grid defaults on,
  // matching modeling.
  const cinematic = createCinematicOptions();
  let previewGridVisible = $state(true);
  let previewViewer = $state<{ zoomToFill: () => void } | undefined>(undefined);

  $effect(() => {
    inventoryPanes.write(layout);
  });

  // Systems come straight from the compiled payload (`raw.systems`), in model
  // order — the same source `model.systems()` reads, but with full_name/icon/
  // tags for search and cards.
  let systems = $derived.by<InventorySystem[]>(() =>
    (raw?.systems ?? []).map((s) => ({
      label: s.label,
      full_name: s.full_name ?? "",
      icon: s.icon,
      tags: s.tags ?? [],
    })),
  );

  // ── Protocols ───────────────────────────────────────────────────────────────
  let protocols = $derived<ProtocolData[]>(protocolDataList(model));
  let componentsByKey = $derived(componentDataByKey(model));
  let allConnections = $derived(connectionDataList(model));
  // How many ports name each protocol, for the list cards. protocolUsage skips
  // instances, so each port is counted once.
  let protocolPortCounts = $derived(
    new Map<string, number>(
      protocols.map((p): [string, number] => [
        p.label,
        protocolUsage(p.label, componentsByKey, protocols, allConnections).ports
          .length,
      ]),
    ),
  );
  let filteredProtocols = $derived(filterProtocols(protocols, query));
  let openProtocol = $derived(
    protocols.find((p) => p.label === selectedProtocol) ?? null,
  );
  let openProtocolUsage = $derived(
    openProtocol === null
      ? null
      : protocolUsage(
          openProtocol.label,
          componentsByKey,
          protocols,
          allConnections,
        ),
  );
  let openProtocolMessages = $derived(
    openProtocol === null ? [] : protocolMessages(model, openProtocol.label),
  );

  let onlyWithViews = $state(false);

  let filtered = $derived(
    filterWithViews(
      filterDefinitions(definitions, { tab: activeTab, query }),
      onlyWithViews,
      (d) => hasDefaultView(projectModel.sources, d.label),
    ),
  );

  let filteredSystems = $derived(
    filterWithViews(filterSystems(systems, query), onlyWithViews, (s) =>
      boundViews.some((v) => v.system === s.label),
    ),
  );

  // The rows the sidebar actually shows for the active tab.
  let visibleLabels = $derived(
    activeTab === InventoryTab.Protocols
      ? []
      : activeTab === InventoryTab.Systems
        ? filteredSystems.map((s) => s.label)
        : filtered.map((d) => d.label),
  );

  // ── The inspected entity lives in the URL path ─────────────────────────────
  //
  // `/projects/<id>/inventory/<label>`, so the address bar always names what the
  // detail pane shows: it can be shared, bookmarked, and the browser's
  // back/forward buttons move between entities. `selectedLabel` stays the source
  // of truth for rendering and the URL mirrors it in both directions — clicks go
  // through selectLabel, the URL is only ever *adopted* (see the effect below),
  // so the two can never fight. Same shape as Modeling's open view.
  function labelUrl(label: string | null): ResolvedPathname {
    return resolve("/projects/[namespace]/[project]/inventory/[...label]", {
      ...projectParams(projectId ?? ""),
      label: label ?? "",
    });
  }

  // Opens `label` (or nothing, for the bare page) and makes the URL name it.
  // `replace` rewrites the current history entry instead of pushing a new one —
  // used when the URL is being canonicalised (a bare page, a search that hides
  // the open entity) rather than moved to by the user.
  function selectLabel(label: string | null, replace = false): void {
    selectedLabel = label;
    navigateTo(labelUrl(label), replace);
  }

  // Moves to `url` unless the address bar already shows it. The query counts:
  // the Protocols tab is `?tab=protocols` on the same path an entity uses.
  function navigateTo(url: ResolvedPathname, replace = false): void {
    if (url === page.url.pathname + page.url.search) return;
    void goto(url, { replace, reset: false });
  }

  // The last entity this page settled on. Non-reactive: it exists so a
  // navigation this page performed itself (selectLabel writes the state first,
  // the URL a tick later) is not mistaken for the user pressing back, which
  // would undo the very click that caused it.
  let lastHandledLabel: string | null = null;

  // A `?tab=protocols` navigation is async: selectTab switches the tab
  // synchronously for instant feedback while the URL catches up a tick
  // later. The entity effect below must not run a fallback in that window —
  // it would replace the Protocols goto with a bare-path one. Cleared when
  // the query lands (first branch below) or when the tab moves on.
  let navigatingToProtocols = $state(false);

  // The Protocols tab is addressed by query (`?tab=protocols[&protocol=…]`),
  // so the URL decides whether it is open. This effect is declared before the
  // entity effect below, so a cold protocol link settles the tab first. Reads
  // of the tab and the open protocol are untracked: a click writes them before
  // the URL catches up, and reacting to that lag would undo the click.
  $effect(() => {
    if (!modelReady) return;
    if (page.url.searchParams.get("tab") !== InventoryTab.Protocols) return;
    if (untrack(() => activeTab) !== InventoryTab.Protocols) {
      activeTab = InventoryTab.Protocols;
    }
    const requested = page.url.searchParams.get("protocol");
    const open =
      requested !== null && protocols.some((p) => p.label === requested)
        ? requested
        : null;
    if (open !== untrack(() => selectedProtocol)) selectedProtocol = open;
  });

  $effect(() => {
    // Before the model is read there is nothing to resolve the path against —
    // and a cold deep link would be rewritten to the bare page if we tried.
    if (!modelReady) return;
    // The Protocols URL names no entity, so there is nothing to resolve here.
    // Keep the bookkeeping cleared so leaving the tab resolves afresh.
    if (page.url.searchParams.get("tab") === InventoryTab.Protocols) {
      lastHandledLabel = null;
      navigatingToProtocols = false;
      return;
    }
    // A `?tab=protocols` goto is still in flight (or was superseded by an
    // entity tab click, which clears the flag above via activeTab): wait for
    // the URL instead of falling back against the stale one.
    if (activeTab !== InventoryTab.Protocols) navigatingToProtocols = false;
    if (navigatingToProtocols) return;
    const requested = requestedLabel;
    const isNewPath = requested !== lastHandledLabel;
    if (isNewPath) {
      lastHandledLabel = requested;
      // A new path names an entity, so it ends the Protocols tab.
      if (activeTab === InventoryTab.Protocols) {
        activeTab = InventoryTab.Systems;
      }
      const isOpenable =
        requested !== "" &&
        (definitions.some((d) => d.label === requested) ||
          systems.some((s) => s.label === requested));
      if (isOpenable) {
        selectedLabel = requested;
        // Keep the tab on the kind that holds the deep-linked entity, so the
        // sidebar shows the open row instead of falling back elsewhere.
        if (systems.some((s) => s.label === requested)) {
          activeTab = InventoryTab.Systems;
        } else if (definitions.some((d) => d.label === requested)) {
          activeTab = InventoryTab.Components;
        }
        return;
      }
    }
    // Nothing openable in the path — a bare page, or an entity that has since
    // been renamed or deleted — or a settled URL whose tab/filter changed
    // underneath it (e.g. switching from Systems to Components leaves the
    // system selection invisible). The open entity has to be one the current
    // filter still shows, so fall back to the first match and take the URL
    // with it: the address bar must keep naming what the detail pane shows.
    if (visibleLabels.length === 0) {
      if (selectedLabel !== null) selectLabel(null, true);
      return;
    }
    if (selectedLabel !== null && visibleLabels.includes(selectedLabel)) return;
    selectLabel(visibleLabels[0] ?? null, true);
  });

  let selectedDefinition = $derived.by<InventoryDefinition | null>(() => {
    const fromComponents = filtered.find((d) => d.label === selectedLabel);
    if (fromComponents) return fromComponents;
    // Systems reuse the definition card/preview/pane via a synthetic
    // definition — the diagram convention is the same (`views/<label>.hcl`).
    const sys = filteredSystems.find((s) => s.label === selectedLabel);
    if (sys) return systemAsDefinition(sys);
    // The selection may be hidden by the current tab's filter (e.g. a
    // deep link resolved before the tab switch, or a click that cleared it)
    // — still show it rather than a blank pane.
    const anyDef = definitions.find((d) => d.label === selectedLabel);
    if (anyDef) return anyDef;
    const anySys = systems.find((s) => s.label === selectedLabel);
    return anySys ? systemAsDefinition(anySys) : null;
  });

  // Whether the open entity is a system (rather than a component definition).
  // Decides what `handleCreateView` binds the new view to: a system binds to
  // itself, a definition binds to the system that instantiates it.
  let selectedIsSystem = $derived(
    selectedLabel !== null && systems.some((s) => s.label === selectedLabel),
  );

  // ── Clicking a node in the preview focuses the inventory on it ──────────────
  //
  // A node in the preview is a component the user can point at, so clicking it
  // does what clicking its card does — `selectLabel`, and therefore the same URL
  // change and the same back/forward. Explore's node click is the same idea one
  // page over. What a click *means* is decided here because it is this list's
  // question; see definitionLabelForNode.
  let definitionLabels = $derived(definitions.map((d) => d.label));

  function handleSelectNode(index: number): void {
    const label = definitionLabelForNode(raw, definitionLabels, index);
    // Nothing to focus, and saying so would be noise on a canvas that is only a
    // preview.
    if (label === null) return;
    // This list's own rule is that the open entity is one the current filter
    // still shows, and the URL effect below would enforce it by falling back to
    // the first row — undoing the click. Clear the filter instead, so the click
    // lands on the component that was pointed at.
    if (!visibleLabels.includes(label)) {
      query = "";
      activeTab = InventoryTab.Components;
    }
    selectLabel(label);
  }

  let emptyStatePath = $derived(
    selectedDefinition ? defaultViewPath(selectedDefinition.label) : null,
  );

  // Creates the missing component-specific view (`views/<label>.hcl`, bound
  // ── Documentation loading ───────────────────────────────────────────────────
  // The selected definition's doc is the VFS file `docs/<label>.md` (same
  // convention as Modeling's "Open documentation"). One object: content
  // (null when missing) + the label it was loaded for, guarding against
  // flashing the previous doc mid-load.
  let selectedDoc = $state<{ content: string | null; label: string | null }>({
    content: null,
    label: null,
  });

  $effect(() => {
    const id = projectId;
    const label = selectedDefinition?.label;
    if (!id || !label) {
      selectedDoc = { content: null, label: label ?? null };
      return;
    }
    let cancelled = false;
    const fs = openProjectFs(projectStore, id);
    fs.readFile(`docs/${label}.md`)
      .then((content) => {
        if (cancelled) return;
        selectedDoc = { content, label };
      })
      .catch(() => {
        if (cancelled) return;
        selectedDoc = { content: null, label };
      });
    return () => {
      cancelled = true;
    };
  });

  // undefined while the newly-selected definition's doc is still loading.
  let docContent = $derived(
    selectedDoc.label === selectedDefinition?.label
      ? selectedDoc.content
      : undefined,
  );

  async function handleSaveDoc(label: string, content: string): Promise<void> {
    const id = projectId;
    if (!id) return;
    const fs = openProjectFs(projectStore, id);
    try {
      await fs.mkdir("docs", { recursive: true });
      await fs.writeFile(`docs/${label}.md`, content);
    } catch (error) {
      if (!isLockRefusal(error)) throw error;
      await handleInventoryLockLost();
      return;
    }
    // A debounced write can land after an entity switch: only refresh the
    // viewer state when its entity is still selected, otherwise the new
    // selection would flash "Loading…" until its own load lands. Reopening
    // the written entity reads the file fresh anyway.
    if (selectedDefinition?.label !== label) return;
    selectedDoc = { content, label };
  }

  // Creates a new system or component definition from the sidebar button
  // (above the search box). Both kinds go through a creation modal: systems
  // through a name-only `CreateSystemModal`, components through the shared
  // `CreateComponentModal` locked to "New Component Definition" (no instance
  // placement from here — this page only adds top-level definitions). A blank,
  // slash-containing or already-taken name is a silent no-op. On success the
  // list refreshes from disk and the new entity is selected.
  let creatingEntity = $state(false);
  // Which creation modal is open, if any. One union, not three booleans:
  // the modals are mutually exclusive, so the type enforces the invariant.
  let openCreator = $state<"entity" | "system" | "protocol" | null>(null);

  // Follower reload: another tab wrote and the poll saw a new version.
  // Invalidates the store cache first so the model and the doc re-read
  // from the truth, then reloads both. Silent — the badge names the
  // holder. The doc's pending debounced write is owned by DetailPane,
  // which watches the version itself and drops to view mode; the parent
  // cannot reach that debouncer, so it only re-reads the file.
  async function reloadForFollower(): Promise<void> {
    const idAtStart = projectId;
    if (!idAtStart) return;
    const labelAtStart = selectedDefinition?.label ?? null;
    projectStore.invalidate();
    await projectModel.reload();
    if (projectId !== idAtStart) return;
    if (labelAtStart === null) return;
    if (selectedDefinition?.label !== labelAtStart) return;
    const fs = openProjectFs(projectStore, idAtStart);
    const fresh = await fs
      .readFile(`docs/${labelAtStart}.md`)
      .catch(() => null);
    if (projectId !== idAtStart) return;
    if (selectedDefinition?.label !== labelAtStart) return;
    selectedDoc = { content: fresh, label: labelAtStart };
  }

  $effect(() => {
    const id = projectId ?? null;
    if (id !== lastFollowerProjectId) {
      lastFollowerProjectId = id;
      appliedVersion = null;
    }
    const current = projectLock.version;
    const busy = openCreator !== null || pendingRename !== null;
    const step = followVersion(appliedVersion, current, {
      mine: projectLock.holding || projectLock.versionMine,
      busy,
    });
    if (step === "wait") return;
    appliedVersion = current;
    if (step === "reload") void reloadForFollower();
  });

  // Parents the modal's inspector shows alongside the new definition's key.
  // Nothing is ever placed under them from here — the modal needs the list,
  // and the systems are the only containers this page knows.
  let modalParents = $derived(
    systems.map((s) => ({
      key: s.label,
      label: s.label,
      isSystem: true,
      path: s.label,
    })),
  );

  async function handleAddEntity(): Promise<void> {
    const id = projectId;
    if (!id || creatingEntity || readonly) return;
    if (activeTab === InventoryTab.Protocols) {
      openCreator = "protocol";
      return;
    }
    if (activeTab === InventoryTab.Systems) {
      openCreator = "system";
      return;
    }
    openCreator = "entity";
  }

  async function handleSystemCreate(label: string): Promise<void> {
    openCreator = null;
    const id = projectId;
    if (!id || creatingEntity) return;
    const trimmed = label.trim();
    if (trimmed === "" || trimmed.includes("/")) return;
    // The system is already there — open it rather than writing a no-op.
    if (systems.some((s) => s.label === trimmed)) {
      selectLabel(trimmed);
      return;
    }
    creatingEntity = true;
    try {
      const fs = openProjectFs(projectStore, id);
      const targetPath = PROJECT_MARKER;
      const content = await fs.readFile(targetPath).catch(() => "");
      const result = await applyModelMutation(fs, targetPath, content, {
        kind: "add_system",
        label: trimmed,
      });
      if (result.locked) {
        await handleInventoryLockLost();
        return;
      }
      if (!result.applied) return;
      await projectModel.reload();
      selectLabel(trimmed);
    } catch (error) {
      console.error("Failed to create inventory entity:", error);
    } finally {
      creatingEntity = false;
    }
  }

  async function handleModalCreate(
    data: CreateComponentRequest,
  ): Promise<void> {
    openCreator = null;
    const id = projectId;
    if (!id || creatingEntity) return;
    const label = data.label.trim();
    if (label === "" || label.includes("/")) return;
    // The definition is already there — open it rather than writing a no-op.
    if (definitions.some((d) => d.label === label)) {
      selectLabel(label);
      return;
    }
    creatingEntity = true;
    try {
      const fs = openProjectFs(projectStore, id);
      const targetPath = PROJECT_MARKER;
      const content = await fs.readFile(targetPath).catch(() => "");
      const result = await applyModelMutation(fs, targetPath, content, {
        kind: "add_component_definition",
        label,
        options: data.definition,
      });
      if (result.locked) {
        await handleInventoryLockLost();
        return;
      }
      if (!result.applied) return;
      await projectModel.reload();
      selectLabel(label);
    } catch (error) {
      console.error("Failed to create inventory entity:", error);
    } finally {
      creatingEntity = false;
    }
  }

  // The path is the definition's own label, which is what `update_component`
  // expects for a top-level definition. A system label is not a component path
  // at all and would be refused, which is why systems go through
  // `handleSystemStyleChange` (`update_system`) instead.
  let applyingStyle = $state(false);

  async function applyStyleOp(
    op:
      | { kind: "update_component"; patch: ComponentPatch }
      | {
          kind: "update_system";
          patch: SystemPatch;
        },
    errorMessage: string,
  ): Promise<void> {
    const id = projectId;
    const label = selectedDefinition?.label;
    if (!id || !label || applyingStyle) return;
    applyingStyle = true;
    try {
      const fs = openProjectFs(projectStore, id);
      const targetPath = PROJECT_MARKER;
      const content = await fs.readFile(targetPath).catch(() => "");
      const result = await applyModelMutation(fs, targetPath, content, {
        ...op,
        path: label,
      });
      if (result.locked) {
        await handleInventoryLockLost();
        return;
      }
      if (!result.applied) return;
      await projectModel.reload();
    } catch (error) {
      console.error(errorMessage, error);
    } finally {
      applyingStyle = false;
    }
  }

  async function handleStyleChange(patch: ComponentPatch): Promise<void> {
    await applyStyleOp(
      { kind: "update_component", patch },
      "Failed to update inventory component style:",
    );
  }

  // Systems carry only `full_name` and `icon`: the `SystemPatch` type keeps
  // component-only keys from reaching the op, where Rust rejects them.
  async function handleSystemStyleChange(patch: SystemPatch): Promise<void> {
    await applyStyleOp(
      { kind: "update_system", patch },
      "Failed to update inventory system style:",
    );
  }

  // ── Renames ──────────────────────────────────────────────────────────────
  // One `rename_component` (definition), `rename_system` or `rename_protocol`
  // (see the Protocols section) model op plus the view-file rewrites and the
  // docs-file move it causes, as a single undo step. After apply the open entity navigates to the new label
  // (`selectedLabel` addresses entities by label); undo puts the model, the
  // views, the docs file and the selection all back. All three ask for
  // confirmation first (`RenameConfirmModal`): the label is an address other
  // parts of the project use.

  function refuseWhenReadonly(): boolean {
    if (!readonly) return false;
    const holder = projectLock.lockedBy;
    toastState.show(
      holder !== null
        ? `This project is locked by ${holder} — read-only`
        : "This project is read-only",
      "warning",
    );
    return true;
  }

  // The rename waiting for confirmation; `null` keeps the dialog shut.
  let pendingRename = $state<RenameRequest | null>(null);

  async function handleRenameDefinition(newLabel: string): Promise<void> {
    const oldLabel = selectedDefinition?.label;
    if (!projectId || !oldLabel || selectedIsSystem) return;
    if (refuseWhenReadonly() || newLabel === oldLabel) return;
    const taken = definitions
      .map((d) => d.label)
      .filter((label) => label !== oldLabel);
    const problem = nameProblem("definition", newLabel, taken);
    if (problem !== undefined) {
      // DetailPane already shows this inline; the toast is the backstop for
      // a race (another definition taking the name between render and commit).
      toastState.show(`Change refused: ${problem}`, "error");
      await projectModel.reload();
      return;
    }
    pendingRename = {
      kind: "definition",
      from: oldLabel,
      to: newLabel,
      impact: definitionRenameImpact(
        oldLabel,
        comps,
        model?.component_keys() ?? [],
        projectModel.sources,
        typeof docContent === "string",
      ),
    };
  }

  async function handleRenameSystem(newLabel: string): Promise<void> {
    const oldLabel = selectedDefinition?.label;
    if (!projectId || !oldLabel || !selectedIsSystem) return;
    if (refuseWhenReadonly() || newLabel === oldLabel) return;
    const taken = systems
      .map((s) => s.label)
      .filter((label) => label !== oldLabel);
    const problem = nameProblem("system", newLabel, taken);
    if (problem !== undefined) {
      toastState.show(`Change refused: ${problem}`, "error");
      await projectModel.reload();
      return;
    }
    pendingRename = {
      kind: "system",
      from: oldLabel,
      to: newLabel,
      impact: systemRenameImpact(
        oldLabel,
        model?.component_keys() ?? [],
        boundViews,
        typeof docContent === "string",
      ),
    };
  }

  async function confirmRename(): Promise<void> {
    const request = pendingRename;
    pendingRename = null;
    if (request === null || refuseWhenReadonly()) return;
    const { from, to } = request;
    if (request.kind === "protocol") {
      const op: ModelMutationOp = {
        kind: "rename_protocol",
        path: from,
        newLabel: to,
      };
      await runRename(op, from, to, selectProtocol);
      return;
    }
    const op: ModelMutationOp =
      request.kind === "definition"
        ? { kind: "rename_component", path: from, newLabel: to }
        : { kind: "rename_system", path: from, newLabel: to };
    await runRename(op, from, to, selectLabel);
  }

  // Runs `op`, a rename of the entity labelled `from` to `to`, and follows it
  // outside the model file (every view file, the docs file) as one undo step.
  // There is no open editable view on this page (the preview is read-only),
  // so every view file is rewritten. `select` opens the entity under its new
  // label; undo reopens it under the old one.
  async function runRename(
    op: ModelMutationOp,
    from: string,
    to: string,
    select: (label: string) => void,
  ): Promise<void> {
    const id = projectId;
    if (!id) return;
    const fs = openProjectFs(projectStore, id);
    const targetPath = PROJECT_MARKER;
    const readMain = async (): Promise<string> =>
      (await readFileOrNull(fs, targetPath)) ?? "";

    const tx = fileTransaction({
      label: `rename ${from}`,
      fs,
      info: {
        kind: "rename",
        from,
        to,
        entity: select === selectProtocol ? "protocol" : "label",
      } satisfies RenameInfo,
      run: async (): Promise<FileChange[] | null> => {
        const before = await readMain();
        const result = await applyModelMutation(fs, targetPath, before, op);
        if (result.locked) {
          await handleInventoryLockLost();
          return null;
        }
        if (!result.applied) {
          toastState.show(
            `Change refused: ${result.refusal ?? "the model would become invalid"}`,
            "error",
          );
          return null;
        }
        const changes: FileChange[] = [
          { path: targetPath, before, after: await readMain() },
        ];
        await projectModel.reload();
        try {
          // There is no open editable view on this page (the preview is
          // read-only), so every view file is rewritten.
          const followed = await followRenames(fs, result.renames ?? [], null);
          changes.push(...(await followedChanges(fs, followed)));
        } catch (error) {
          if (!isLockRefusal(error)) throw error;
          await handleInventoryLockLost();
          return null;
        }
        // Views and docs changed after the model reload above: reload again
        // so the bound views and the description follow.
        if (changes.length > 1) await projectModel.reload();
        select(to);
        return changes;
      },
    });

    await history.execute(tx);
  }

  // ── Protocols ──────────────────────────────────────────────────────────────
  // Protocol ops run through the same dispatcher as the rest of the page. A
  // refusal is always shown as a toast: unlike the other edits here, which fail
  // quietly, a protocol edit that did not apply has to say why.

  // Opens a protocol (or none) and makes the URL name it.
  function selectProtocol(label: string | null): void {
    selectedProtocol = label;
    navigateTo(inventoryProtocolHref(projectId, label));
  }

  // Clicking a tab. Leaving the Protocols tab moves the URL off `?tab=`, onto
  // an entity the new tab can show.
  function selectTab(tab: InventoryTab): void {
    activeTab = tab;
    if (tab === InventoryTab.Protocols) {
      // Synchronous for instant feedback; the entity effect holds its
      // fallback until this goto lands (see navigatingToProtocols).
      navigatingToProtocols = true;
      navigateTo(inventoryProtocolHref(projectId, selectedProtocol));
      return;
    }
    if (page.url.searchParams.get("tab") !== InventoryTab.Protocols) return;
    const keep =
      selectedLabel !== null && visibleLabels.includes(selectedLabel);
    selectLabel(keep ? selectedLabel : (visibleLabels[0] ?? null), true);
  }

  // Applies one op and reports whether it landed. A refusal is shown with its
  // reason, and the caller decides what to do with the open protocol.
  async function applyProtocolOp(op: ModelMutationOp): Promise<boolean> {
    const id = projectId;
    if (!id) return false;
    try {
      const fs = openProjectFs(projectStore, id);
      const targetPath = PROJECT_MARKER;
      const content = await fs.readFile(targetPath).catch(() => "");
      const result = await applyModelMutation(fs, targetPath, content, op);
      if (result.locked) {
        await handleInventoryLockLost();
        return false;
      }
      if (!result.applied) {
        toastState.show(
          `Change refused: ${result.refusal ?? "the model would become invalid"}`,
          "error",
        );
        return false;
      }
      await projectModel.reload();
      return true;
    } catch (error) {
      console.error("Failed to change protocol:", error);
      return false;
    }
  }

  async function handleProtocolCreate(data: {
    label: string;
    full_name: string;
    leaf: boolean;
  }): Promise<void> {
    openCreator = null;
    if (creatingEntity) return;
    // The protocol is already there — open it rather than writing a no-op.
    if (protocols.some((p) => p.label === data.label)) {
      selectProtocol(data.label);
      return;
    }
    creatingEntity = true;
    try {
      const applied = await applyProtocolOp({
        kind: "add_protocol",
        label: data.label,
        options: { full_name: data.full_name, leaf: data.leaf },
      });
      if (applied) selectProtocol(data.label);
    } finally {
      creatingEntity = false;
    }
  }

  async function handleProtocolUpdate(patch: ProtocolPatch): Promise<boolean> {
    const label = openProtocol?.label;
    if (label === undefined) return false;
    return applyProtocolOp({ kind: "update_protocol", path: label, patch });
  }

  // Asks to rename the open protocol: every port and `encapsulates` entry
  // naming it follows, after the same confirmation and with the same undo as
  // definition and system renames. The pane checks the name first; this is
  // the backstop.
  function handleRenameProtocol(newLabel: string): Promise<void> {
    const oldLabel = openProtocol?.label;
    if (oldLabel === undefined || newLabel === oldLabel) {
      return Promise.resolve();
    }
    if (refuseWhenReadonly()) return Promise.resolve();
    const taken = protocols
      .map((p) => p.label)
      .filter((label) => label !== oldLabel);
    const problem = nameProblem("protocol", newLabel, taken);
    if (problem !== undefined) {
      toastState.show(`Change refused: ${problem}`, "error");
      return Promise.resolve();
    }
    pendingRename = {
      kind: "protocol",
      from: oldLabel,
      to: newLabel,
      impact: protocolRenameImpact(
        openProtocolUsage ?? { ports: [], listedBy: [] },
      ),
    };
    return Promise.resolve();
  }

  async function handleDeleteProtocol(): Promise<void> {
    const label = openProtocol?.label;
    if (label === undefined) return;
    if (await applyProtocolOp({ kind: "delete_protocol", path: label })) {
      selectProtocol(null);
    }
  }

  // ── Deletion ───────────────────────────────────────────────────────────────
  // The Delete tab blocks while the entity is still referenced: a component
  // with live instances (its placements, by model key), a system with bound
  // views (which would dangle with E006). The blockers are recomputed from
  // the compiled model + sources on every render, so removing the last
  // instance/view unlocks the confirm input without a reload.
  let deleteBlockers = $derived.by<string[]>(() => {
    const label = selectedDefinition?.label;
    if (!label) return [];
    if (selectedIsSystem) {
      return viewsBoundToSystem(boundViews, label);
    }
    return instancePathsForDefinition(
      comps,
      model?.component_keys() ?? [],
      label,
    );
  });

  // Every `views/*.hcl` file with its bound system, parsed from the project
  // sources. Malformed view files are skipped — they are someone else's
  // diagnostic, not this tab's problem.
  let boundViews = $derived.by<{ path: string; system: string }[]>(() => {
    const views: { path: string; system: string }[] = [];
    for (const source of projectModel.sources) {
      if (!source.filename.startsWith(`${VIEW_LAYOUT_DIR}/`)) continue;
      if (!source.filename.endsWith(".hcl")) continue;
      try {
        for (const view of parse_views(source.content)) {
          views.push({ path: source.filename, system: view.system ?? "" });
        }
      } catch {
        /* Skip unparseable view files. */
      }
    }
    return views;
  });

  async function handleDeleteEntity(): Promise<void> {
    const id = projectId;
    const label = selectedDefinition?.label;
    if (!id || !label) return;
    try {
      const fs = openProjectFs(projectStore, id);
      const targetPath = PROJECT_MARKER;
      const content = await fs.readFile(targetPath).catch(() => "");
      const result = await applyModelMutation(
        fs,
        targetPath,
        content,
        selectedIsSystem
          ? { kind: "delete_system", path: label }
          : { kind: "delete_component", path: label },
      );
      if (result.locked) {
        await handleInventoryLockLost();
        return;
      }
      if (!result.applied) return;
      await projectModel.reload();
      selectLabel(null);
    } catch (error) {
      console.error("Failed to delete inventory entity:", error);
    }
  }

  // Creates the missing component-specific view (`views/<label>.hcl`, bound
  // to the system that instantiates the definition) and opens Modeling on that
  // very view, addressed by its path.
  let creatingView = $state(false);

  async function handleCreateView(): Promise<void> {
    const def = selectedDefinition;
    const id = projectId;
    if (!def || !id || creatingView) return;
    creatingView = true;
    try {
      const fs = openProjectFs(projectStore, id);
      // A system binds its view to itself; a definition binds to the system
      // that instantiates it. Either way the diagram lives at
      // `views/<label>.hcl` — the same name the preview already probed.
      const system = selectedIsSystem
        ? def.label
        : preferredViewSystem(
            comps,
            model?.systems().map((s) => s.label) ?? [],
            def.label,
          );
      let path = defaultViewPath(def.label);
      // A view of that name kept in a folder is opened instead: two views
      // cannot share a name.
      const taken = viewWithName(
        await fs.readdir(VIEW_LAYOUT_DIR, { recursive: true }).catch(() => []),
        `${def.label}.hcl`,
      );
      if (taken !== undefined) {
        path = `${VIEW_LAYOUT_DIR}/${taken}`;
      } else {
        try {
          await writeDiagramLayoutFile(
            fs,
            path,
            emptyDiagramLayout(system),
            system,
          );
        } catch (error) {
          if (!isLockRefusal(error)) throw error;
          await handleInventoryLockLost();
          return;
        }
      }
      // The view's own path relative to `views/` — the modeling route is a rest
      // param, so this is a plain path suffix, `views/` already being implied.
      await goto(
        resolve("/projects/[namespace]/[project]/modeling/[...view]", {
          ...projectParams(id),
          view: path.slice(`${VIEW_LAYOUT_DIR}/`.length),
        }),
      );
    } catch (error) {
      console.error("Failed to create inventory view:", error);
    } finally {
      creatingView = false;
    }
  }
</script>

<svelte:window onkeydown={handleRenameKeydown} />

<div
  data-testid="inventory-workspace"
  class="flex flex-col md:flex-row flex-1 w-full h-screen overflow-y-auto md:overflow-hidden bg-base-200"
>
  {#if !projectId}
    <div class="flex-1 flex items-center justify-center p-4">
      <EmptyState
        icon={builtin("folder-open")}
        title="No project selected"
        description="Select or create a project to browse its inventory."
      >
        {#snippet actions()}
          <a href={resolve("/projects")} class="btn btn-primary">
            Back to projects
          </a>
        {/snippet}
      </EmptyState>
    </div>
  {:else}
    <!-- Left panel: Inventory Browser. The Pane owns the header, width and
         hide/restore rail; the browser content below is unchanged. -->
    <Pane
      scope="inventory"
      title="Inventory Browser"
      side="left"
      width={layout.leftWidth}
      hidden={layout.leftHidden}
      onhide={() => (layout = inventoryPanes.hide(layout, "left"))}
      onshow={() => (layout = inventoryPanes.show(layout, "left"))}
    >
      <div class="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden p-3">
        <!-- Filter tabs -->
        <div
          class="tabs tabs-border tabs-sm flex-nowrap"
          role="tablist"
          aria-label="Inventory filters"
          data-tour={TOUR_TARGETS.inventory}
        >
          {#each INVENTORY_TABS as tab (tab)}
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              class="tab {activeTab === tab ? 'tab-active' : ''}"
              onclick={() => selectTab(tab)}
            >
              {tab === InventoryTab.Components
                ? "Components"
                : tab === InventoryTab.Systems
                  ? "Systems"
                  : "Protocols"}
            </button>
          {/each}
        </div>

        <!-- Free-text search + add -->
        <div class="flex items-center gap-2">
          <input
            type="search"
            class="input input-sm flex-1 min-w-0"
            placeholder="Search inventory…"
            aria-label="Search inventory"
            bind:value={query}
          />
          <button
            type="button"
            class="btn btn-primary btn-xs shrink-0"
            disabled={creatingEntity || readonly}
            onclick={() => void handleAddEntity()}
            data-testid="inventory-add-entity"
          >
            {creatingEntity ? "Creating…" : "+ New"}
          </button>
        </div>

        {#if activeTab !== InventoryTab.Protocols}
          <CheckboxField
            label="Only with defined views"
            bind:checked={onlyWithViews}
          />
        {/if}

        <!-- Entity list -->
        <div class="flex-1 overflow-y-auto flex flex-col gap-2 pr-1 min-h-0">
          {#if activeTab === InventoryTab.Protocols}
            {#if filteredProtocols.length === 0}
              <EmptyHint centered>
                {#if protocols.length === 0}
                  No protocols in this model yet.
                {:else}
                  Nothing matches "{query}".
                {/if}
              </EmptyHint>
            {:else}
              {#each filteredProtocols as protocol (protocol.label)}
                <ProtocolCard
                  {protocol}
                  portCount={protocolPortCounts.get(protocol.label) ?? 0}
                  selected={protocol.label === selectedProtocol}
                  onselect={(label) => selectProtocol(label)}
                />
              {/each}
            {/if}
          {:else if activeTab === InventoryTab.Systems}
            {#if filteredSystems.length === 0}
              <EmptyHint centered>
                {#if systems.length === 0}
                  No systems in this model yet.
                {:else if onlyWithViews && query.trim() === ""}
                  No systems with defined views.
                {:else}
                  Nothing matches "{query}".
                {/if}
              </EmptyHint>
            {:else}
              {#each filteredSystems.map(systemAsDefinition) as definition (definition.label)}
                <DefinitionCard
                  {definition}
                  selected={definition.label === selectedLabel}
                  showLevel={false}
                  onselect={(label) => selectLabel(label)}
                />
              {/each}
            {/if}
          {:else if filtered.length === 0}
            <EmptyHint centered>
              {#if definitions.length === 0}
                No component definitions in this model yet.
              {:else if onlyWithViews && query.trim() === ""}
                No components with defined views.
              {:else}
                Nothing matches "{query}".
              {/if}
            </EmptyHint>
          {:else}
            {#each filtered as definition (definition.label)}
              <DefinitionCard
                {definition}
                selected={definition.label === selectedLabel}
                onselect={(label) => selectLabel(label)}
              />
            {/each}
          {/if}
        </div>
      </div>
    </Pane>

    <Splitter
      testid="inventory-splitter-left"
      panelName="browser"
      value={layout.leftWidth}
      hidden={layout.leftHidden}
      onresize={(dx) =>
        (layout = inventoryPanes.resize(
          layout,
          "left",
          Math.min(
            layout.leftWidth + dx,
            viewportCap(SIDE_PANEL_WIDTH_FRACTION, "width"),
          ),
        ))}
    />

    <!-- Centre: the diagram preview fills whatever the panels leave over.
         Below `md` the workspace stacks and scrolls, so this wrapper is
         natural-height there (`flex-none`) and only stretches on desktop. -->
    <div class="flex flex-none md:flex-1 min-w-0 min-h-0">
      <div
        data-testid="inventory-diagram"
        class="relative flex-1 min-w-0 min-h-[320px] md:min-h-0 bg-base-200 flex items-center justify-center overflow-hidden"
      >
        {#if activeTab === InventoryTab.Protocols}
          <EmptyHint centered data-testid="inventory-protocol-centre">
            Protocols have no diagram. Their details are in the panel on the
            right.
          </EmptyHint>
        {:else if selectedDefinition}
          <DiagramViewer
            bind:this={previewViewer}
            {projectId}
            diagramPath={`${selectedDefinition.label}.hcl`}
            gridVisible={previewGridVisible}
            {cinematic}
            onSelectComponent={handleSelectNode}
            linkLabel={(node) => `${node.label}, open in inventory`}
          >
            {#snippet whenMissing()}
              <div
                class="flex h-full w-full items-center justify-center p-6 text-center"
                data-testid="inventory-empty-diagram"
              >
                <div class="card bg-base-200/80 border border-base-content/10">
                  <div class="card-body items-center max-w-md">
                    <p class="text-sm text-base-content/70">
                      Please create a default view diagram under
                      <code class="inline-code">
                        {emptyStatePath}
                      </code>
                    </p>
                    <button
                      type="button"
                      class="btn btn-primary btn-sm mt-3"
                      disabled={creatingView || readonly}
                      onclick={() => void handleCreateView()}
                      data-testid="inventory-create-view"
                    >
                      {creatingView
                        ? "Creating…"
                        : selectedIsSystem
                          ? "Create a view for this system"
                          : "Create a view for this component"}
                    </button>
                  </div>
                </div>
              </div>
            {/snippet}
          </DiagramViewer>
          <DiagramToolbar
            bind:gridVisible={previewGridVisible}
            bind:cinematic={cinematic.enabled}
            onzoomtofill={() => previewViewer?.zoomToFill()}
          />
        {:else}
          <EmptyHint centered>
            Select an entity to preview its default diagram.
          </EmptyHint>
        {/if}
      </div>
    </div>

    <Splitter
      testid="inventory-splitter-right"
      panelName="details"
      value={layout.rightWidth}
      hidden={layout.rightHidden}
      onresize={(dx) =>
        (layout = inventoryPanes.resize(
          layout,
          "right",
          Math.min(
            layout.rightWidth - dx,
            viewportCap(SIDE_PANEL_WIDTH_FRACTION, "width"),
          ),
        ))}
    />

    <!-- Right panel: entity details. The DetailPane content is unchanged. -->
    <Pane
      scope="inventory"
      title="Details"
      side="right"
      width={layout.rightWidth}
      hidden={layout.rightHidden}
      onhide={() => (layout = inventoryPanes.hide(layout, "right"))}
      onshow={() => (layout = inventoryPanes.show(layout, "right"))}
    >
      {#if activeTab === InventoryTab.Protocols}
        {#if openProtocol !== null && openProtocolUsage !== null}
          <ProtocolDetailPane
            {projectId}
            protocol={openProtocol}
            allProtocols={protocols}
            messages={openProtocolMessages}
            usage={openProtocolUsage}
            onupdate={handleProtocolUpdate}
            ondelete={handleDeleteProtocol}
            onrename={handleRenameProtocol}
            {readonly}
          />
        {:else}
          <EmptyHint centered>
            Select a protocol in the Inventory Browser to inspect it.
          </EmptyHint>
        {/if}
      {:else}
        <DetailPane
          definition={selectedDefinition}
          {docContent}
          ondocsave={handleSaveDoc}
          onstylechange={selectedIsSystem ? undefined : handleStyleChange}
          onsystemstylechange={selectedIsSystem
            ? handleSystemStyleChange
            : undefined}
          {deleteBlockers}
          deleteBlockerKind={selectedIsSystem ? "view" : "instance"}
          ondelete={handleDeleteEntity}
          onrename={selectedIsSystem
            ? (newLabel) => handleRenameSystem(newLabel)
            : (newLabel) => handleRenameDefinition(newLabel)}
          takenLabels={selectedIsSystem
            ? systems.map((s) => s.label)
            : definitions.map((d) => d.label)}
          {readonly}
        />
      {/if}
    </Pane>

    <CreateComponentModal
      isOpen={openCreator === "entity"}
      availableParents={modalParents}
      reusableDefinitions={[]}
      allowReuse={false}
      defaultParentKey={modalParents[0]?.key}
      oncreate={(data) => void handleModalCreate(data)}
      onclose={() => (openCreator = null)}
    />
    <CreateSystemModal
      isOpen={openCreator === "system"}
      oncreate={(label) => void handleSystemCreate(label)}
      onclose={() => (openCreator = null)}
    />
    <RenameConfirmModal
      request={pendingRename}
      onconfirm={confirmRename}
      onclose={() => (pendingRename = null)}
    />
    <CreateProtocolModal
      isOpen={openCreator === "protocol"}
      existingLabels={protocols.map((p) => p.label)}
      oncreate={(data) => void handleProtocolCreate(data)}
      onclose={() => (openCreator = null)}
    />
  {/if}
</div>
