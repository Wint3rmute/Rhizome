<script lang="ts">
  // The Flows page (proposal 0008): one screen to read and edit Flows.
  //
  // Reading (`/flows`, `/flows/<flow>/play/<step>`): the Flows are listed on
  // the left with a search box; picking one plays it at once on the right,
  // one step at a time on the step's saved view, with its targets
  // highlighted. Edit (`/flows/<flow>/edit?step=<step>`) switches the same
  // canvas into edit mode: the left pane shows the Flow's title and steps,
  // the step card's title and description become editable, clicking an
  // instance or a connection toggles its highlight, and a right pane holds
  // the highlight search, the highlighted list and Change view. Done goes
  // back to reading at the same step. The canvas stays mounted between the
  // two, so switching keeps the camera where it is.
  //
  // Everything is drawn from the project sources already in memory, so
  // reading never writes a view. Every edit rewrites the whole
  // `flows/<flow>.hcl` file as one entry on the project's shared history
  // (`flowEditing.ts`). Viewers, someone else's lock and a pinned revision
  // or baseline get no Edit button, and an edit link opens read-only.
  import { isTypingTarget } from "../../../../../shortcuts/registry";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { MediaQuery } from "svelte/reactivity";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import { projectLock } from "../../../../../collab/projectLock.svelte";
  import EmptyState from "../../../../../components/EmptyState.svelte";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import MarkdownEditor from "../../../../../components/editor/MarkdownEditor.svelte";
  import Markdown from "../../../../../components/Markdown.svelte";
  import { projectParams } from "../../../../../vfs/projectId";
  import type { CinematicOptions } from "../modeling/cinematic";
  import { createCinematicOptions } from "../modeling/cinematicOptions.svelte";
  import DiagramSceneView from "../modeling/DiagramSceneView.svelte";
  import DocHoverCard from "../../../../../components/DocHoverCard.svelte";
  import ThreadsPanel from "../../../../../components/threads/ThreadsPanel.svelte";
  import { ThreadsUi } from "../../../../../threads/threadsUi.svelte";
  import { ComponentDocs } from "../modeling/componentDocs.svelte";
  import { screenZoom } from "../../../../../components/hoverRest";
  import ThreadPinsLayer from "../modeling/ThreadPinsLayer.svelte";
  import Pane from "../../../../../components/modular_ui/Pane.svelte";
  import Splitter from "../../../../../components/modular_ui/Splitter.svelte";
  import {
    SIDE_PANEL_WIDTH_FRACTION,
    viewportCap,
  } from "../../../../../components/modular_ui/viewport";
  import { flowPanes } from "./panes";
  import { safeGetItem, safeSetItem } from "../../../../../safeStorage";
  import DeleteFlowModal from "./DeleteFlowModal.svelte";
  import FlowHighlightPane from "./FlowHighlightPane.svelte";
  import FlowSidebar from "./FlowSidebar.svelte";
  import FlowStepsPane from "./FlowStepsPane.svelte";
  import { FlowEditController } from "./flowEditController.svelte";
  import { historyKey, withStep } from "./flowEditing";
  import { FlowPlayback } from "./flowPlayback.svelte";
  import { displayName, missingReason, viewFileOf } from "./playback";

  let {
    projectId,
    flowLabel,
    mode,
    stepLabel,
    search = "",
    onNavigate,
    onExit,
  }: {
    projectId: string;
    /** The Flow on the right; `undefined` opens the first one. */
    flowLabel: string | undefined;
    mode: "play" | "edit";
    /** The step to show; `undefined` (or "") is the first. */
    stepLabel: string | undefined;
    /** The page's query string, with `?` (a pinned revision; `step` in
     * edit mode). */
    search?: string;
    onNavigate: (href: ResolvedPathname, replace: boolean) => void;
    onExit: () => void;
  } = $props();

  const projectModel = getProjectModel();
  const readonly = $derived(projectLock.readonly);
  let editing = $derived(mode === "edit" && flowLabel !== undefined);
  // On a phone the player docks at the bottom, controls lowest, where a
  // thumb reaches them. Editing keeps it on top, clear of the keyboard.
  const phone = new MediaQuery("width < 48rem");
  let docked = $derived(phone.current && !editing);

  /** The Flow's file when it fails to parse. */
  let brokenFlow = $derived(
    projectModel.brokenFlows.find((candidate) => candidate.id === flowLabel),
  );
  let codeHref = $derived(
    `${resolve("/projects/[namespace]/[project]/code", projectParams(projectId))}?file=${encodeURIComponent(
      brokenFlow?.path ?? "",
    )}` as ResolvedPathname,
  );
  const brokenIcon = builtin("triangle-exclamation-point");
  const flowIcon = builtin("route");
  const playback = new FlowPlayback({
    projectModel,
    flowLabel: () => flowLabel,
    stepLabel: () => stepLabel,
    editing: () => editing,
    select,
  });
  const edit = new FlowEditController({
    projectId: () => projectId,
    projectModel,
    flowLabel: () => flowLabel,
    editing: () => editing,
    readonly: () => readonly,
    playback,
    select,
  });

  // ── URLs ─────────────────────────────────────────────────────────────────

  /** The query kept on links (a pinned revision), without `step`. */
  let keptSearch = $derived(withStep(search, undefined));

  function playHref(flow: string, label = ""): ResolvedPathname {
    return `${resolve(
      "/projects/[namespace]/[project]/flows/[flow]/play/[[step]]",
      { ...projectParams(projectId), flow, step: label },
    )}${keptSearch}` as ResolvedPathname;
  }

  function editHref(flow: string, label: string | undefined): ResolvedPathname {
    return `${resolve("/projects/[namespace]/[project]/flows/[flow]/edit", {
      ...projectParams(projectId),
      flow,
    })}${withStep(keptSearch, label)}` as ResolvedPathname;
  }

  let flowsHref = $derived(
    `${resolve(
      "/projects/[namespace]/[project]/flows",
      projectParams(projectId),
    )}${keptSearch}` as ResolvedPathname,
  );

  // Entering the page opens the first Flow: the first that plays, or else
  // the first whose file does not parse, which says how to fix it. It
  // replaces `/flows` in the browser's history, so Back leaves the page.
  let firstFlow = $derived(
    projectModel.flows[0]?.label ?? projectModel.brokenFlows[0]?.id,
  );
  $effect(() => {
    if (!projectModel.ready || flowLabel !== undefined) return;
    if (firstFlow !== undefined) onNavigate(playHref(firstFlow), true);
  });

  /** Shows step `label` of the open Flow, in the current mode. */
  function select(label: string | undefined): void {
    if (flowLabel === undefined) return;
    if (editing) {
      if (label !== stepLabel) onNavigate(editHref(flowLabel, label), true);
    } else if (label !== undefined) {
      onNavigate(playHref(flowLabel, label), false);
    }
  }

  // All steps: a menu of the Flow's steps under its trigger. Escape or a
  // click outside closes it (Escape never exits the Flow while it is open),
  // and it opens scrolled to the current step.
  let allStepsOpen = $state(false);
  let allStepsMenu = $state<HTMLElement | null>(null);
  let allStepsTrigger = $state<HTMLButtonElement | null>(null);
  const chevronDown = builtin("chevron-down");

  function closeAllSteps(refocus: boolean): void {
    allStepsOpen = false;
    if (refocus) allStepsTrigger?.focus();
  }

  $effect(() => {
    if (!allStepsOpen || !allStepsMenu) return;
    allStepsMenu
      .querySelector('[aria-current="step"]')
      ?.scrollIntoView({ block: "nearest" });
  });

  function onpointerdown(event: PointerEvent): void {
    if (!allStepsOpen) return;
    const target = event.target as Node | null;
    if (target && allStepsMenu?.parentElement?.contains(target)) return;
    allStepsOpen = false;
  }

  // Comment threads on the step's view: pins over the canvas (hidden or
  // shown from the Flow list's toggle), a pin opens its thread in a panel.
  const threads = new ThreadsUi();
  $effect(() => {
    // Re-read when the poll's thread cursor moves.
    void projectLock.threadsCursor;
    threads.sync(projectId);
  });

  /** A link to the step's view in Modeling as it was at `revision`. */
  function threadThenHref(revision: number): string {
    return `${resolve("/projects/[namespace]/[project]/modeling/[...view]", {
      ...projectParams(projectId),
      view: viewFileOf(projectModel.sources, playback.step?.view ?? ""),
    })}?revision=${String(revision)}`;
  }

  // Component documentation by the cursor, as in Modeling's viewer, unless
  // the reader turned it off in the Flow list (remembered across reloads).
  const DOC_POPUPS_KEY = "rhizome-flows-doc-popups";
  let docPopups = $state(safeGetItem(DOC_POPUPS_KEY) !== "false");
  $effect(() => {
    safeSetItem(DOC_POPUPS_KEY, String(docPopups));
  });
  // Cinematic mode: the played view in the Modeling viewer's isometric tilt.
  let cinematic: CinematicOptions = createCinematicOptions();
  const componentDocs = new ComponentDocs();
  $effect(() => componentDocs.load(projectModel.fs));
  let stageEl = $state<HTMLDivElement | null>(null);
  let stageSize = $state({ w: 0, h: 0 });
  let hovered = $state<{
    index: number;
    x: number;
    y: number;
    zoom: number;
  } | null>(null);
  function onNodeHover(index: number | null, event?: MouseEvent): void {
    if (index === null || !event || !stageEl) {
      hovered = null;
      return;
    }
    const rect = stageEl.getBoundingClientRect();
    hovered = {
      index,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      zoom: screenZoom(event),
    };
  }
  let hoveredDoc = $derived(
    hovered === null
      ? null
      : componentDocs.hoverDoc(projectModel.components[hovered.index]),
  );

  /** How long after the camera lands the step's highlights start fading in
   * (they stay hidden while it glides; see the styles below). */
  const HIGHLIGHT_REVEAL_DELAY_MS = 500;
  const CARD_MARGIN = 16;

  // The side panes' widths and hidden flags, shared shape with Modeling,
  // Inventory and Code, persisted across reloads.
  let layout = $state(flowPanes.read());

  $effect(() => {
    flowPanes.write(layout);
  });

  /** A pane's width after a splitter drag, capped to the viewport share. */
  function resized(width: number): number {
    return Math.min(width, viewportCap(SIDE_PANEL_WIDTH_FRACTION, "width"));
  }

  // ── The Flow itself ──────────────────────────────────────────────────────

  let deletingFlow = $state(false);

  async function deleteFlow(): Promise<void> {
    deletingFlow = false;
    if (await edit.deleteFlow()) onNavigate(flowsHref, false);
  }

  // ── Keys ─────────────────────────────────────────────────────────────────

  function onkeydown(event: KeyboardEvent): void {
    if (allStepsOpen && event.key === "Escape") {
      event.preventDefault();
      closeAllSteps(true);
      return;
    }
    if (deletingFlow || document.querySelector(".modal-open")) return;
    const direction = historyKey(event);
    if (direction !== null) {
      if (readonly) return;
      event.preventDefault();
      void edit.stepHistory(direction);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    if (isTypingTarget(event.target) || playback.step === undefined) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      playback.go(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      playback.go(1);
    } else if (event.key === "Escape" && !editing) {
      event.preventDefault();
      onExit();
    }
  }
</script>

<svelte:window {onkeydown} {onpointerdown} />

<div
  data-testid={editing ? "flow-editor" : "flow-player"}
  class="flex flex-1 min-w-0 min-h-0 w-full h-full overflow-hidden"
>
  <Pane
    scope="flows"
    title={editing && playback.flow ? "Steps" : "Flows"}
    side="left"
    width={layout.leftWidth}
    hidden={layout.leftHidden}
    responsive={false}
    onhide={() => (layout = flowPanes.hide(layout, "left"))}
    onshow={() => (layout = flowPanes.show(layout, "left"))}
  >
    {#if editing && playback.flow}
      <FlowStepsPane
        flow={playback.flow}
        index={playback.index}
        {readonly}
        onSelect={select}
        onMove={(label, to) => void edit.move(label, to)}
        onAdd={edit.addStep}
        onDuplicate={edit.duplicate}
        onDelete={edit.removeStep}
        onRename={edit.rename}
        onDeleteFlow={() => (deletingFlow = true)}
      />
    {:else}
      <FlowSidebar
        {projectId}
        selected={flowLabel}
        {readonly}
        views={playback.views}
        search={keptSearch}
        {threads}
        bind:docPopups
        bind:cinematic={cinematic.enabled}
        playHref={(label) => playHref(label)}
        onCreated={(label) => onNavigate(editHref(label, undefined), false)}
        onDeleted={(label) => {
          if (label === flowLabel) onNavigate(flowsHref, false);
        }}
      />
    {/if}
  </Pane>

  <Splitter
    testid="flows-splitter-left"
    panelName={editing && playback.flow ? "steps" : "flows"}
    value={layout.leftWidth}
    hidden={layout.leftHidden}
    responsive={false}
    onresize={(dx) =>
      (layout = flowPanes.resize(
        layout,
        "left",
        resized(layout.leftWidth + dx),
      ))}
  />

  <div
    class="relative flex-1 min-w-0 min-h-0 overflow-hidden bg-base-200"
    bind:this={stageEl}
    bind:clientWidth={stageSize.w}
    bind:clientHeight={stageSize.h}
  >
    {#if !projectModel.ready || (flowLabel === undefined && firstFlow !== undefined)}
      <EmptyHint centered>Loading…</EmptyHint>
    {:else if flowLabel === undefined}
      <div class="flex h-full items-center justify-center p-4">
        <EmptyState
          icon={flowIcon}
          title="No Flows yet"
          description="Create a Flow to walk readers through your views."
          testid="flows-empty"
        />
      </div>
    {:else if brokenFlow !== undefined}
      <div class="flex h-full items-center justify-center p-4">
        <EmptyState
          icon={brokenIcon}
          tone="error"
          title="{brokenFlow.id} has syntax errors"
          description="This Flow's file could not be parsed, so it cannot be played or edited here. Fix it in the Code page."
          testid="flow-broken"
        >
          {#snippet actions()}
            <a class="btn btn-primary btn-sm" href={codeHref}>
              Open in Code page
            </a>
          {/snippet}
        </EmptyState>
      </div>
    {:else if playback.flow === undefined}
      <div class="flex h-full items-center justify-center p-4">
        <div class="card bg-base-100 border border-base-300 w-96">
          <div class="card-body">
            <h2 class="card-title">No Flow named “{flowLabel}”</h2>
            <p>
              It may have been renamed or deleted, or its file does not parse.
            </p>
            <div class="card-actions justify-end">
              <button type="button" class="btn btn-primary" onclick={onExit}>
                Back
              </button>
            </div>
          </div>
        </div>
      </div>
    {:else if playback.step === undefined}
      <!-- No steps yet, or a step link whose step is gone. -->
      <div class="flex h-full items-center justify-center p-4">
        <div class="card bg-base-100 border border-base-300 w-[28rem]">
          <div class="card-body" data-testid="flow-step-missing">
            <h2 class="card-title">{displayName(playback.flow)}</h2>
            {#if playback.steps.length === 0}
              <p>This Flow has no steps yet.</p>
            {:else}
              <p>
                This Flow has no step “{stepLabel}”. It may have been renamed or
                deleted. Pick a step to continue:
              </p>
              <ul class="menu w-full p-0 shadow-none bg-transparent">
                {#each playback.steps as candidate, i (candidate.label)}
                  <li>
                    <a href={playHref(playback.flow.label, candidate.label)}>
                      <span class="badge badge-ghost badge-sm">{i + 1}</span>
                      {displayName(candidate)}
                    </a>
                  </li>
                {/each}
              </ul>
            {/if}
            <div class="card-actions justify-end">
              {#if !readonly && !editing}
                <a class="btn" href={editHref(playback.flow.label, undefined)}>
                  Edit
                </a>
              {/if}
              <button type="button" class="btn" onclick={onExit}>Exit</button>
            </div>
          </div>
        </div>
      </div>
    {:else}
      <div
        class={[
          "flow-stage absolute inset-0",
          playback.cameraMoving && "revealing",
        ]}
        style="--flow-reveal-delay: {HIGHLIGHT_REVEAL_DELAY_MS}ms"
      >
        {#if playback.flowScene && playback.framed}
          <DiagramSceneView
            scene={playback.framed.scene}
            focus={playback.framed.focus}
            viewKey={playback.framed.viewKey}
            gridVisible
            {cinematic}
            linkNodes={edit.canEdit}
            linkLabel={edit.nodeLinkLabel}
            onNodeClick={edit.canEdit ? edit.onNodeClick : undefined}
            onEdgeClick={edit.canEdit ? edit.onEdgeClick : undefined}
            {onNodeHover}
            zoom={playback.framed.zoom}
            bind:moving={playback.cameraMoving}
            covered={playback.cardWidth > 0
              ? {
                  width: playback.cardWidth + 2 * CARD_MARGIN,
                  height: playback.cardHeight + 2 * CARD_MARGIN,
                  bottom: docked,
                }
              : undefined}
          >
            {#snippet overlay(scene, ov)}
              {#if threads.available}
                <ThreadPinsLayer
                  {scene}
                  me={threads.me}
                  canComment={threads.canComment}
                  opacity={ov.opacity}
                  visible={threads.visible}
                  showResolved={threads.showResolved}
                  threads={threads.store.threads.filter(
                    (thread) => thread.view === ov.key,
                  )}
                  store={threads.store}
                  selectedId={threads.selectedId}
                  previewId={threads.previewId}
                  onPreview={() => (threads.previewId = null)}
                  onPinClick={(id) => threads.open(id)}
                />
              {/if}
            {/snippet}
          </DiagramSceneView>
          <DocHoverCard
            doc={docPopups ? hoveredDoc : null}
            at={hovered}
            container={stageSize}
            zoom={hovered?.zoom ?? 1}
          />
        {:else}
          <div
            class="flex h-full items-center justify-center p-4"
            data-testid="flow-view-missing"
          >
            <EmptyHint>
              {#if playback.step.view === undefined}
                This step names no view.
              {:else}
                The view “{playback.step.view}” does not exist.
              {/if}
              {#if edit.canEdit}
                Use Change view on the right.
              {/if}
            </EmptyHint>
          </div>
        {/if}
      </div>

      <section
        bind:this={playback.cardEl}
        bind:clientWidth={playback.cardWidth}
        bind:clientHeight={playback.cardHeight}
        data-testid="flow-step-panel"
        aria-label="Flow step"
        class="card bg-base-100 border border-base-300 shadow-(--shadow-overlay) absolute z-10 flex {docked
          ? 'inset-x-0 bottom-0 max-h-1/2 flex-col-reverse rounded-b-none'
          : 'top-4 left-4 w-[30rem] max-w-[calc(100%-2rem)] max-h-[calc(100%-2rem)] flex-col'}"
      >
        <!-- Controls on the card's anchored edge (top, or bottom when
             docked): they stay put however long the step text is. -->
        <div
          class="border-base-300 p-3 flex flex-wrap items-center gap-2 {docked
            ? 'border-t'
            : 'border-b'}"
        >
          <button
            type="button"
            class="btn btn-sm"
            disabled={playback.index === 0}
            onclick={() => playback.go(-1)}
            aria-keyshortcuts="ArrowLeft"
          >
            Previous
          </button>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            disabled={playback.isLast}
            onclick={() => playback.go(1)}
            aria-keyshortcuts="ArrowRight"
          >
            {playback.isLast && !editing ? "Finished" : "Next"}
          </button>
          {#if !editing}
            <div
              class={[
                "dropdown",
                allStepsOpen && "dropdown-open",
                docked && "dropdown-top",
                docked && "static",
              ]}
            >
              <button
                type="button"
                class="btn btn-sm btn-ghost gap-1"
                aria-expanded={allStepsOpen}
                aria-controls="flow-all-steps"
                bind:this={allStepsTrigger}
                onclick={() => (allStepsOpen = !allStepsOpen)}
              >
                All steps
                <Icon
                  icon={chevronDown}
                  class="h-3.5 w-3.5 transition-transform {allStepsOpen
                    ? 'rotate-180'
                    : ''}"
                />
              </button>
              {#if allStepsOpen}
                <ul
                  id="flow-all-steps"
                  bind:this={allStepsMenu}
                  class="dropdown-content menu border z-20 max-h-80 flex-nowrap overflow-y-auto {docked
                    ? 'left-2 bottom-14! w-[calc(100%-1rem)]'
                    : 'mt-1 w-96 max-w-[calc(100vw-3rem)]'}"
                  aria-label="All steps"
                >
                  {#each playback.steps as candidate, i (candidate.label)}
                    <li class="w-full min-w-0">
                      <a
                        href={playHref(playback.flow.label, candidate.label)}
                        class="flex! w-full min-w-0 items-center gap-2"
                        title={displayName(candidate)}
                        aria-current={i === playback.index ? "step" : undefined}
                        onclick={() => closeAllSteps(false)}
                      >
                        <span
                          class="w-5 shrink-0 text-xs tabular-nums text-right text-muted"
                        >
                          {i + 1}
                        </span>
                        <span class="flex-1 min-w-0 truncate">
                          {displayName(candidate)}
                        </span>
                        {#if candidate.view}
                          <span
                            class="max-w-[40%] shrink-0 font-mono text-xs text-muted truncate text-right"
                          >
                            {candidate.view}
                          </span>
                        {/if}
                      </a>
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/if}
          <span class="flex-1"></span>
          {#if editing}
            <a
              class="btn btn-sm btn-primary"
              href={playHref(playback.flow.label, playback.step.label)}
            >
              Done
            </a>
          {:else}
            {#if !readonly}
              <a
                class="btn btn-sm"
                href={editHref(playback.flow.label, playback.step.label)}
              >
                Edit
              </a>
            {/if}
          {/if}
        </div>
        <div class="card-body gap-3 min-h-0 overflow-y-auto">
          <div class="flex items-center justify-between gap-2 text-sm">
            <span class="truncate text-muted">
              {displayName(playback.flow)}
            </span>
            <span
              class="badge badge-ghost shrink-0"
              data-testid="flow-step-count"
            >
              Step {(playback.index ?? 0) + 1} of {playback.steps.length}
            </span>
          </div>
          {#if editing}
            <input
              class="input input-sm w-full font-semibold"
              aria-label="Step title"
              placeholder={playback.step.label}
              bind:value={edit.titleDraft}
              disabled={readonly}
              onchange={edit.saveTitle}
              onkeydown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
            <p class="text-xs text-muted">
              Link label <code>{playback.step.label}</code>
              {#if playback.step.view}· View: {playback.step.view}{/if}
            </p>
            {#key playback.step.label}
              <MarkdownEditor
                label="Step description"
                placeholder="What happens in this step"
                bind:value={edit.descriptionDraft}
                disabled={readonly}
                onblur={edit.saveDescription}
              />
            {/key}
            {#if readonly}
              <p
                role="status"
                class="text-xs text-muted"
                data-testid="flow-editor-readonly"
              >
                You can read this Flow, but not change it here.
              </p>
            {/if}
          {:else}
            <div>
              <h2 class="card-title" data-testid="flow-step-title">
                {displayName(playback.step)}
              </h2>
              {#if playback.step.view !== undefined}
                <p class="text-xs text-muted" data-testid="flow-step-view">
                  View: {playback.step.view}
                </p>
              {/if}
            </div>
            {#if playback.step.description}
              <Markdown content={playback.step.description} />
            {/if}
            {#if playback.missing.length > 0}
              <div role="status" class="alert alert-warning alert-soft text-sm">
                <div>
                  <p class="font-medium">Not shown in this view:</p>
                  <ul class="list-disc pl-4" data-testid="flow-missing-targets">
                    {#each playback.missing as target (target.ref)}
                      <li data-status={target.status}>
                        <code>{target.ref}</code>
                        {missingReason(target)}
                      </li>
                    {/each}
                  </ul>
                </div>
              </div>
            {/if}
          {/if}
        </div>
      </section>
    {/if}
    {#if threads.available && threads.sidebar && playback.step?.view}
      <div class="absolute inset-y-0 right-0 z-20 flex">
        <ThreadsPanel
          view={playback.step.view}
          store={threads.store}
          me={threads.me}
          canComment={threads.canComment}
          owns={threads.owns}
          bind:selectedId={threads.selectedId}
          bind:showResolved={threads.showResolved}
          thenHref={threadThenHref}
          onClose={() => threads.closeSidebar()}
        />
      </div>
    {/if}
  </div>

  {#if editing && playback.flow && playback.step}
    <Splitter
      testid="flows-splitter-right"
      panelName="highlights"
      value={layout.rightWidth}
      hidden={layout.rightHidden}
      responsive={false}
      onresize={(dx) =>
        (layout = flowPanes.resize(
          layout,
          "right",
          resized(layout.rightWidth - dx),
        ))}
    />
    <Pane
      scope="flows"
      title="Highlights"
      side="right"
      width={layout.rightWidth}
      hidden={layout.rightHidden}
      responsive={false}
      onhide={() => (layout = flowPanes.hide(layout, "right"))}
      onshow={() => (layout = flowPanes.show(layout, "right"))}
    >
      <FlowHighlightPane
        targets={playback.targets}
        candidates={playback.candidates}
        view={playback.step.view}
        views={playback.views}
        {readonly}
        onToggle={edit.toggle}
        onClear={edit.clear}
        onView={(label) => edit.patchStep("change step view", { view: label })}
        zoom={playback.zoom}
        onZoom={edit.setZoom}
      />
    </Pane>
  {/if}
</div>

<DeleteFlowModal
  open={deletingFlow}
  name={playback.flow ? displayName(playback.flow) : (flowLabel ?? "")}
  steps={playback.steps.length}
  ondelete={() => void deleteFlow()}
  onclose={() => (deletingFlow = false)}
/>

<style>
  /* The step's highlights pulse so the eye finds them on a busy view:
     instances in their spotlight frame, connections along their route. The
     spotlight dims less than a route, so the frame never fades out. While
     the camera glides they stay hidden (connections in their plain colour);
     HIGHLIGHT_REVEAL_DELAY_MS after it lands (--flow-reveal-delay) they
     fade in over 500ms, then pulse. */
  .flow-stage :global(.diagram-spotlight) {
    animation:
      flow-fade-in 500ms ease-out var(--flow-reveal-delay) backwards,
      flow-spotlight 1.4s ease-in-out calc(var(--flow-reveal-delay) + 500ms)
        infinite;
  }
  .flow-stage :global(.diagram-edge--highlighted .diagram-edge-line) {
    animation:
      flow-route-in 500ms ease-out var(--flow-reveal-delay) backwards,
      flow-pulse 1.4s ease-in-out calc(var(--flow-reveal-delay) + 500ms)
        infinite;
  }
  .flow-stage :global(.diagram-edge--highlighted .diagram-edge-head) {
    animation:
      flow-head-in 500ms ease-out var(--flow-reveal-delay) backwards,
      flow-pulse 1.4s ease-in-out calc(var(--flow-reveal-delay) + 500ms)
        infinite;
  }
  /* A highlighted connection's label: its accent outline arrives with the
     route's colour, but doesn't pulse. */
  .flow-stage :global(.diagram-label--highlighted rect) {
    animation: flow-route-in 500ms ease-out var(--flow-reveal-delay) backwards;
  }
  .flow-stage.revealing :global(.diagram-label--highlighted rect) {
    animation: none;
    stroke: var(--line-strong);
  }
  .flow-stage.revealing :global(.diagram-spotlight) {
    animation: none;
    opacity: 0;
  }
  .flow-stage.revealing :global(.diagram-edge--highlighted .diagram-edge-line) {
    animation: none;
    stroke: var(--line-strong);
  }
  .flow-stage.revealing :global(.diagram-edge--highlighted .diagram-edge-head) {
    animation: none;
    fill: var(--line-strong);
  }

  @keyframes -global-flow-route-in {
    from {
      stroke: var(--line-strong);
    }
  }

  @keyframes -global-flow-head-in {
    from {
      fill: var(--line-strong);
    }
  }

  @keyframes -global-flow-fade-in {
    from {
      opacity: 0;
    }
  }

  @keyframes -global-flow-pulse {
    50% {
      opacity: 0.3;
    }
  }

  @keyframes -global-flow-spotlight {
    50% {
      opacity: 0.45;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .flow-stage :global(.diagram-spotlight),
    .flow-stage :global(.diagram-edge--highlighted .diagram-edge-line),
    .flow-stage :global(.diagram-edge--highlighted .diagram-edge-head) {
      animation: none;
    }
  }
</style>
