<script lang="ts">
  import type { ViewOverlay } from "../modeling/transition.svelte";
  import { projectParams } from "../../../../../vfs/projectId";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import EmptyState from "../../../../../components/EmptyState.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { page } from "$app/state";
  import { SvelteURLSearchParams } from "svelte/reactivity";
  import {
    getCurrentProjectId,
    projectStore,
  } from "../../../../../ProjectState.svelte";
  import { type Dirent, openProjectFs } from "../../../../../vfs/fs";
  import FileTree from "../code/FileTree.svelte";
  import DiagramViewer from "../modeling/DiagramViewer.svelte";
  import DiagramToolbar from "../modeling/DiagramToolbar.svelte";
  import EmbedDiagramButton from "../modeling/EmbedDiagramButton.svelte";
  import ViewerPanel from "../modeling/ViewerPanel.svelte";
  import Pane from "../../../../../components/modular_ui/Pane.svelte";
  import Splitter from "../../../../../components/modular_ui/Splitter.svelte";
  import {
    SIDE_PANEL_WIDTH_FRACTION,
    viewportCap,
  } from "../../../../../components/modular_ui/viewport";
  import { explorePanes } from "./panes";
  import {
    DEFAULT_CINEMATIC,
    type CinematicOptions,
  } from "../modeling/cinematic";
  import { listRenderableViews } from "./renderableViews";
  import type { DiagramScene } from "../modeling/scene";
  import { TOUR_TARGETS } from "../../../../../tour/tourTargets";
  import ThreadPinsLayer from "../modeling/ThreadPinsLayer.svelte";
  import ContextMenu from "../modeling/ContextMenu.svelte";
  import NewThread from "../../../../../components/threads/NewThread.svelte";
  import ThreadsPanel from "../../../../../components/threads/ThreadsPanel.svelte";
  import { projectThreads } from "../../../../../threads/projectThreads.svelte";
  import {
    ThreadsUi,
    viewLabelOf,
  } from "../../../../../threads/threadsUi.svelte";
  import { projectLock } from "../../../../../collab/projectLock.svelte";

  let {
    projectId = null,
    embedBaseUrl = null,
  }: {
    projectId?: string | null;
    embedBaseUrl?: string | null;
  } = $props();

  let effectiveProjectId = $derived(projectId ?? getCurrentProjectId());
  let diagramEntries = $state<Dirent[]>([]);
  let selectedDiagramPath = $state<string | null>(null);

  // Modular workspace layout: the diagrams sidebar's width and hidden flag
  // in one serializable store, persisted across reloads like Modeling,
  // Inventory and Code.
  let paneLayout = $state(explorePanes.read());

  $effect(() => {
    explorePanes.write(paneLayout);
  });

  // Minimal toolbar state (explore re-uses the modeling toolbar with only
  // "Zoom to Fill" and the "Grid" on/off swap). Grid defaults on, matching modeling.
  let gridVisible = $state(true);
  // Cinematic presentation state (transient, never persisted — same as
  // modeling/): the Viewer panel in the sidebar writes straight into it.
  let cinematic: CinematicOptions = $state({ ...DEFAULT_CINEMATIC });
  let viewer = $state<{ zoomToFill: () => void } | undefined>(undefined);

  // Threads on the open view (database mode): pins over the picture and the
  // side panel, behind the toolbar's Threads toggle. `?thread=<id>` (a link
  // from the inbox) opens that thread on its view.
  let commentMenu = $state<{ x: number; y: number; action: () => void } | null>(
    null,
  );
  const threads = new ThreadsUi();
  let viewLabel = $derived(viewLabelOf(selectedDiagramPath));
  let linkedThread = $derived(Number(page.url.searchParams.get("thread")));

  $effect(() => {
    if (Number.isInteger(linkedThread) && linkedThread > 0) {
      threads.preview(linkedThread);
    }
  });

  $effect(() => {
    // Re-read when the poll's thread cursor moves.
    void projectLock.threadsCursor;
    threads.sync(effectiveProjectId);
  });

  // A linked thread on another view: open that view.
  $effect(() => {
    const id = threads.previewId;
    if (id === null || !projectThreads.loaded) return;
    const thread = projectThreads.threads.find((t) => t.id === id);
    if (!thread || thread.view === viewLabel) return;
    const entry = diagramEntries.find(
      (candidate) => viewLabelOf(candidate.path) === thread.view,
    );
    if (entry) navigateToDiagram(entry.path);
  });

  /** The open view as it was at `revision`. */
  function thenHref(revision: number): string {
    const params = new SvelteURLSearchParams(page.url.search);
    params.delete("thread");
    params.set("revision", String(revision));
    return `${page.url.pathname}?${params.toString()}`;
  }

  function navigateToDiagram(path: string, replace = false) {
    // `page.url` is readonly, so the `diagram` param is set on a mutable copy
    // that is then serialized into the `goto` target. Built from `resolve()`
    // so the base path (static adapter under a sub-path) is preserved; the
    // query selects the diagram.
    const params = new SvelteURLSearchParams(page.url.search);
    if (params.get("diagram") === path) return;
    params.set("diagram", path);
    const base = resolve(
      "/projects/[namespace]/[project]/explore",
      projectParams(effectiveProjectId ?? ""),
    );
    void goto(
      `${base}?${params.toString()}${page.url.hash}` as ResolvedPathname,
      {
        replace,
        reset: false,
      },
    );
  }

  $effect(() => {
    const id = effectiveProjectId;
    if (!id) {
      diagramEntries = [];
      selectedDiagramPath = null;
      return;
    }

    let cancelled = false;
    const fs = openProjectFs(projectStore, id);
    listRenderableViews(fs)
      .then((renderable) => {
        if (cancelled) return;
        diagramEntries = renderable;

        const urlParam = page.url.searchParams.get("diagram");
        const matchingParam =
          urlParam && renderable.some((e) => e.path === urlParam)
            ? urlParam
            : null;
        const first = renderable[0]?.path ?? null;
        selectedDiagramPath = matchingParam ?? first;
        if (!matchingParam && first) navigateToDiagram(first, true);
      })
      .catch(() => {
        if (cancelled) return;
        diagramEntries = [];
        selectedDiagramPath = null;
      });

    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const urlParam = page.url.searchParams.get("diagram");
    if (urlParam && diagramEntries.some((entry) => entry.path === urlParam)) {
      selectedDiagramPath = urlParam;
    }
  });
</script>

<div class="flex flex-col md:flex-row flex-1 w-full h-full overflow-hidden">
  {#if !effectiveProjectId}
    <div class="flex-1 flex items-center justify-center p-4">
      <EmptyState
        icon={builtin("folder-open")}
        title="No project selected"
        description="Select or create a project from the Projects page to explore its diagrams."
      >
        {#snippet actions()}
          <a href={resolve("/projects")} class="btn btn-primary">
            Back to projects
          </a>
        {/snippet}
      </EmptyState>
    </div>
  {:else}
    <!--
      Diagrams sidebar: the page's only chrome — the embed action sits pinned
      at its bottom, so the canvas needs no second navbar of its own. A `Pane`
      like Modeling/Code/Inventory (header + hide rail + drag-resize,
      staying mounted), with the mobile chip row on top and the desktop
      FileTree below. Desktop overflow lives on the tree (not the pane) so
      that button stays put when the list is long.
    -->
    <Pane
      scope="explore"
      title="Diagrams"
      side="left"
      width={paneLayout.leftWidth}
      hidden={paneLayout.leftHidden}
      tourTarget={TOUR_TARGETS.explore}
      onhide={() => (paneLayout = explorePanes.hide(paneLayout, "left"))}
      onshow={() => (paneLayout = explorePanes.show(paneLayout, "left"))}
    >
      <div class="flex-1 min-h-0 flex flex-col overflow-hidden p-4">
        <!-- Mobile: horizontal scrollable diagrams selection -->
        <div
          class="flex md:hidden items-center gap-2 overflow-x-auto py-1 scroll-smooth"
        >
          {#if diagramEntries.length === 0}
            <span class="text-base-content/50 text-xs">No diagrams</span>
          {:else}
            <div class="flex flex-row gap-1.5 shrink-0 items-center">
              {#each diagramEntries as entry (entry.path)}
                <button
                  type="button"
                  class="btn btn-xs shrink-0 whitespace-nowrap {selectedDiagramPath ===
                  entry.path
                    ? 'btn-primary'
                    : 'btn-ghost'}"
                  aria-current={selectedDiagramPath === entry.path
                    ? "true"
                    : undefined}
                  onclick={() => navigateToDiagram(entry.path)}
                >
                  {entry.name}
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <!-- Desktop: vertical FileTree sidebar -->
        <div class="hidden md:flex flex-col flex-1 min-h-0 overflow-y-auto">
          {#if diagramEntries.length === 0}
            <EmptyHint>No diagrams in this project.</EmptyHint>
          {:else}
            <FileTree
              entries={diagramEntries}
              bind:selectedPath={
                () => selectedDiagramPath,
                (path) => {
                  if (path) navigateToDiagram(path);
                }
              }
            />
          {/if}
          <!--
            Viewer (cinematic) controls, re-used from modeling/. Inside the
            scrollable sidebar so a long diagram list never squeezes them out;
            desktop only, like the embed action below.
          -->
          <div class="pt-3 mt-3 border-t border-base-300">
            <ViewerPanel
              bind:enabled={cinematic.enabled}
              bind:rotateX={cinematic.rotateX}
              bind:rotateZ={cinematic.rotateZ}
              bind:scale={cinematic.scale}
              bind:depth={cinematic.depth}
              bind:slabOpacity={cinematic.slabOpacity}
            />
          </div>
        </div>

        <!--
          Embed action for the open diagram, pinned below the tree. Desktop
          only: copying an embed snippet is an authoring aid, not a phone
          task, and on mobile that strip is precious vertical space.
        -->
        {#if selectedDiagramPath}
          <div class="hidden md:block shrink-0 pt-3 border-t border-base-300">
            <EmbedDiagramButton
              projectId={effectiveProjectId}
              diagramPath={selectedDiagramPath}
              baseUrl={embedBaseUrl}
            />
          </div>
        {/if}
      </div>
    </Pane>

    <Splitter
      testid="explore-splitter-left"
      panelName="diagrams"
      value={paneLayout.leftWidth}
      hidden={paneLayout.leftHidden}
      onresize={(dx) =>
        (paneLayout = explorePanes.resize(
          paneLayout,
          "left",
          Math.min(
            paneLayout.leftWidth + dx,
            viewportCap(SIDE_PANEL_WIDTH_FRACTION, "width"),
          ),
        ))}
    />
    <!-- Canvas -->
    <div
      data-testid="explore-canvas"
      class="relative flex-1 min-w-0 min-h-0 w-full h-full bg-base-200 flex items-center justify-center overflow-hidden"
    >
      {#if selectedDiagramPath}
        <DiagramViewer
          bind:this={viewer}
          projectId={effectiveProjectId}
          diagramPath={selectedDiagramPath}
          {gridVisible}
          onOpenDiagram={navigateToDiagram}
          {cinematic}
          overlay={threads.available ? threadPins : undefined}
        />
        <DiagramToolbar
          bind:gridVisible
          bind:threadsVisible={
            () => (threads.available ? threads.visible : undefined),
            (visible) => {
              if (visible) threads.visible = true;
              else threads.hide();
            }
          }
          onzoomtofill={() => viewer?.zoomToFill()}
        />
        {#if threads.canComment && !threads.sidebar && viewLabel !== null}
          <NewThread ui={threads} view={viewLabel} />
        {/if}
      {:else}
        <EmptyHint centered>Select a diagram to explore it.</EmptyHint>
      {/if}
    </div>
    {#if commentMenu}
      <ContextMenu
        x={commentMenu.x}
        y={commentMenu.y}
        items={[{ label: "New comment", action: commentMenu.action }]}
        onclose={() => (commentMenu = null)}
      />
    {/if}
    {#if threads.sidebar && viewLabel !== null}
      <ThreadsPanel
        view={viewLabel}
        store={projectThreads}
        me={threads.me}
        canComment={threads.canComment}
        owns={threads.owns}
        bind:selectedId={threads.selectedId}
        bind:showResolved={threads.showResolved}
        bind:pending={threads.pending}
        {thenHref}
        onClose={() => threads.closeSidebar()}
      />
    {/if}
  {/if}
</div>

{#snippet threadPins({
  scene,
  system,
  zoom,
  viewOverlay,
}: {
  viewOverlay: ViewOverlay;
  scene: DiagramScene;
  zoom: number;
  system: string;
})}
  <ThreadPinsLayer
    canComment={threads.canComment}
    opacity={viewOverlay.opacity}
    onCommentMenu={threads.canComment
      ? (event, hit) => {
          commentMenu = {
            x: event.clientX,
            y: event.clientY,
            action: () => threads.place(hit, system),
          };
        }
      : undefined}
    {zoom}
    {scene}
    visible={threads.visible}
    showResolved={threads.showResolved}
    threads={projectThreads.threads.filter(
      (t) => t.view === viewLabelOf(viewOverlay.key),
    )}
    selectedId={threads.selectedId}
    previewId={threads.previewId}
    onPreview={() => (threads.previewId = null)}
    onPinClick={(id) => threads.open(id)}
  />
{/snippet}
