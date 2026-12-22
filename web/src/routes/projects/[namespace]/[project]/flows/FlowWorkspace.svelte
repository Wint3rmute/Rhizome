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
  import { tick } from "svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import { projectLock } from "../../../../../collab/projectLock.svelte";
  import EmptyState from "../../../../../components/EmptyState.svelte";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import Markdown from "../../../../../components/Markdown.svelte";
  import type { FlowDefinition } from "../../../../../rhizome_wasm_wrapper";
  import { projectParams } from "../../../../../vfs/projectId";
  import type { CinematicOptions } from "../modeling/cinematic";
  import { createCinematicOptions } from "../modeling/cinematicOptions.svelte";
  import DiagramSceneView from "../modeling/DiagramSceneView.svelte";
  import type { DiagramNode } from "../modeling/scene";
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
  import {
    addStepAfter,
    clearHighlights,
    deleteStep,
    duplicateStep,
    isHighlighted,
    moveStep,
    renameFlow,
    toggleHighlight,
    updateStep,
    type HighlightCandidate,
    type HighlightKind,
    type StepEdit,
    type StepPatch,
  } from "./flowEdit";
  import {
    historyKey,
    isFlowEditInfo,
    runFlowEdit,
    stepFlowHistory,
    withStep,
    type FlowEditInfo,
  } from "./flowEditing";
  import { deleteFlowFile, onFlow } from "./flowSave";
  import {
    buildFlowScene,
    connectionRef,
    displayName,
    flowModelOf,
    flowViewOf,
    missingReason,
    missingTargets,
    resolveStep,
    stepIndexOf,
    viewLayoutsOf,
    type ResolvedConnection,
    type ResolvedInstance,
  } from "./playback";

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
    /** The Flow on the right; `undefined` shows only the list. */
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

  let flow = $derived<FlowDefinition | undefined>(
    projectModel.flows.find((candidate) => candidate.label === flowLabel),
  );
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
  let steps = $derived(flow?.steps ?? []);
  let index = $derived.by((): number | undefined => {
    if (!flow) return undefined;
    const found = stepIndexOf(flow, stepLabel);
    // A link to a deleted step: reading explains it, editing moves on.
    if (found === undefined && editing && steps.length > 0) return 0;
    return found;
  });
  let step = $derived(index === undefined ? undefined : steps[index]);

  let layouts = $derived(viewLayoutsOf(projectModel.sources));
  let views = $derived([...layouts.keys()].sort((a, b) => a.localeCompare(b)));
  let model = $derived(flowModelOf(projectModel.model));
  let view = $derived.by(() => {
    const layout =
      step?.view === undefined ? undefined : layouts.get(step.view);
    return layout === undefined
      ? undefined
      : flowViewOf(layout, projectModel.model);
  });
  let resolved = $derived(
    step && view ? resolveStep(step, model, view) : undefined,
  );
  let flowScene = $derived(
    resolved && view ? buildFlowScene(resolved, model, view) : undefined,
  );
  let missing = $derived(resolved ? missingTargets(resolved) : []);

  /** Every highlight of the step, with whether the view shows it. With no
   * view to resolve against, each is listed as missing. */
  let targets = $derived.by((): (ResolvedInstance | ResolvedConnection)[] => {
    if (resolved) return [...resolved.instances, ...resolved.connections];
    return [
      ...(step?.highlight?.instances ?? []).map((ref): ResolvedInstance => ({
        kind: "instance",
        ref,
        status: "missing",
      })),
      ...(step?.highlight?.connections ?? []).map(
        (ref): ResolvedConnection => ({
          kind: "connection",
          ref,
          status: "missing",
        }),
      ),
    ];
  });

  /** What the step could highlight: everything in its view's system. */
  let candidates = $derived.by((): HighlightCandidate[] => {
    if (!view) return [];
    const prefix = `${view.system}/`;
    return [
      ...model.keys
        .filter((key) => key.startsWith(prefix))
        .map((ref): HighlightCandidate => ({ kind: "instances", ref })),
      ...model.connections
        .map(connectionRef)
        .filter((ref) => ref.startsWith(prefix))
        .map((ref): HighlightCandidate => ({ kind: "connections", ref })),
    ];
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

  /** Shows step `label` of the open Flow, in the current mode. */
  function select(label: string | undefined): void {
    if (flowLabel === undefined) return;
    if (editing) {
      if (label !== stepLabel) onNavigate(editHref(flowLabel, label), true);
    } else if (label !== undefined) {
      onNavigate(playHref(flowLabel, label), false);
    }
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  function go(offset: number): void {
    if (index === undefined) return;
    const next = steps[index + offset];
    if (next) select(next.label);
  }

  let isLast = $derived(index !== undefined && index === steps.length - 1);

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

  // The step card floats over the canvas's top-left corner: the camera
  // frames the step's targets beside or below it, whichever shows them
  // larger (the card's 1rem inset counts as covered too).
  // The zoom slider's value while it moves, until the saved step has it;
  // dropped when the step changes. The camera only follows once the slider
  // is let go (`zoomDragging` false), so a drag doesn't zoom at every tick.
  let zoomPreview = $state<number | null>(null);
  let zoomDragging = $state(false);
  let zoomPreviewStep: string | undefined;
  $effect(() => {
    const saved = step?.zoom ?? 1;
    const label = step?.label;
    if (label !== zoomPreviewStep || zoomPreview === saved) {
      zoomPreviewStep = label;
      zoomPreview = null;
      zoomDragging = false;
    }
  });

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
      view: `${step?.view ?? ""}.hcl`,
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

  let cardWidth = $state(0);
  let cardHeight = $state(0);
  let cardEl = $state<HTMLElement | null>(null);
  /** How long after the camera lands the step's highlights start fading in
   * (they stay hidden while it glides; see the styles below). */
  const HIGHLIGHT_REVEAL_DELAY_MS = 500;
  // While the camera glides, highlights wait (see the styles below).
  let cameraMoving = $state(false);
  const CARD_MARGIN = 16;

  // What the canvas shows and frames, handed over in one go: a new step's
  // card resizes right after it renders, and a camera told about the step
  // before the card's new size would glide twice (once for each). So wait
  // for the DOM, measure the card, then pass the step with its size.
  let framed = $state.raw<{
    scene: NonNullable<typeof flowScene>["scene"];
    focus: NonNullable<typeof flowScene>["focus"];
    viewKey: string | null;
    zoom: number;
  } | null>(null);
  $effect(() => {
    const next = flowScene
      ? {
          scene: flowScene.scene,
          focus: flowScene.focus,
          viewKey: step?.view ?? null,
          zoom: zoomDragging
            ? (step?.zoom ?? 1)
            : (zoomPreview ?? step?.zoom ?? 1),
        }
      : null;
    let live = true;
    void tick().then(() => {
      if (!live) return;
      if (cardEl) {
        cardWidth = cardEl.clientWidth;
        cardHeight = cardEl.clientHeight;
      }
      framed = next;
    });
    return () => {
      live = false;
    };
  });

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

  // ── Edits ────────────────────────────────────────────────────────────────

  // Edits run one at a time, each on the file as the previous one left it.
  let queue: Promise<unknown> = Promise.resolve();

  function indexIn(current: FlowDefinition, label: string | undefined) {
    return (current.steps ?? []).findIndex(
      (candidate) => candidate.label === label,
    );
  }

  /**
   * Runs one edit of the Flow as one undo step. `change` gets the Flow read
   * from the file and the index of the step being edited in it (-1 when it
   * is gone), and returns the new Flow and, for step edits, the step to
   * select afterwards.
   */
  function commit(
    label: string,
    change: (current: FlowDefinition, at: number) => StepEdit | FlowDefinition,
  ): Promise<void> {
    const flowName = flowLabel;
    if (readonly || !editing || flowName === undefined) {
      return Promise.resolve();
    }
    const before = step?.label;
    const info: FlowEditInfo = {
      kind: "flow-edit",
      flow: flowName,
      stepBefore: before,
      stepAfter: before,
    };
    const run = queue.then(async () => {
      const applied = await runFlowEdit(projectId, projectModel, {
        label,
        flow: flowName,
        info,
        edit: onFlow((current) => {
          const result = change(current, indexIn(current, before));
          if (!("flow" in result)) return result;
          info.stepAfter =
            result.index === undefined
              ? undefined
              : result.flow.steps?.[result.index]?.label;
          return result.flow;
        }),
      });
      if (applied && info.stepAfter !== before) select(info.stepAfter);
    });
    queue = run.catch(() => undefined);
    return run;
  }

  function patchStep(label: string, patch: StepPatch): void {
    void commit(label, (current, at) =>
      at === -1 ? current : updateStep(current, at, patch),
    );
  }

  function toggle(kind: HighlightKind, ref: string): void {
    const on = isHighlighted(step, kind, ref);
    void commit(
      on ? `remove highlight ${ref}` : `highlight ${ref}`,
      (current, at) =>
        at === -1 ? current : toggleHighlight(current, at, kind, ref),
    );
  }

  function clear(): void {
    void commit("clear highlights", (current, at) =>
      at === -1 ? current : clearHighlights(current, at),
    );
  }

  function addStep(): void {
    void commit("add step", (current, at) =>
      addStepAfter(current, at === -1 ? (current.steps?.length ?? 0) - 1 : at),
    );
  }

  function duplicate(): void {
    void commit("duplicate step", (current, at) =>
      at === -1 ? current : duplicateStep(current, at),
    );
  }

  function removeStep(): void {
    void commit("delete step", (current, at) =>
      at === -1 ? current : deleteStep(current, at),
    );
  }

  async function move(label: string, to: number): Promise<void> {
    // Select the moved step first, so the edit follows it.
    select(label);
    await tick();
    await commit("move step", (current, at) =>
      at === -1 ? current : moveStep(current, at, to),
    );
    await tick();
    document
      .querySelector<HTMLElement>(`[data-step-label="${CSS.escape(label)}"]`)
      ?.focus();
  }

  function rename(name: string): void {
    void commit("rename Flow", (current) => renameFlow(current, name));
  }

  // Step text is saved when its field is left (or on Enter in the title), so
  // one edit of a field is one undo step, not one per key.
  let titleDraft = $derived(step?.full_name ?? "");
  let descriptionDraft = $derived(step?.description ?? "");

  function saveTitle(): void {
    if (titleDraft.trim() === (step?.full_name ?? "")) return;
    patchStep("edit step title", { full_name: titleDraft.trim() });
  }

  function saveDescription(): void {
    if (descriptionDraft === (step?.description ?? "")) return;
    patchStep("edit step description", { description: descriptionDraft });
  }

  // ── Canvas ───────────────────────────────────────────────────────────────

  let canEdit = $derived(editing && !readonly && step !== undefined);

  function onNodeClick(index: number): void {
    const ref = model.keys[index];
    if (ref !== undefined) toggle("instances", ref);
  }

  function onEdgeClick(_event: MouseEvent, edge: { id: string }): void {
    const ref = flowScene?.edgeRefs.get(edge.id);
    if (ref !== undefined) toggle("connections", ref);
  }

  function nodeLinkLabel(node: DiagramNode): string {
    const ref = model.keys[node.index] ?? node.id;
    return isHighlighted(step, "instances", ref)
      ? `Remove highlight from ${ref}`
      : `Highlight ${ref}`;
  }

  // ── The Flow itself ──────────────────────────────────────────────────────

  let deletingFlow = $state(false);

  async function deleteFlow(): Promise<void> {
    deletingFlow = false;
    if (flowLabel === undefined) return;
    await queue;
    const applied = await runFlowEdit(projectId, projectModel, {
      label: `delete Flow ${flowLabel}`,
      flow: flowLabel,
      edit: deleteFlowFile,
    });
    if (applied) onNavigate(flowsHref, false);
  }

  // ── Keys ─────────────────────────────────────────────────────────────────

  async function stepHistory(direction: "undo" | "redo"): Promise<void> {
    await queue;
    const entry = await stepFlowHistory(projectId, projectModel, direction);
    const info: unknown = entry?.info;
    if (editing && isFlowEditInfo(info) && info.flow === flowLabel) {
      select(direction === "undo" ? info.stepBefore : info.stepAfter);
    }
  }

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
      void stepHistory(direction);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    if (isTypingTarget(event.target) || step === undefined) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      go(1);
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
    title={editing && flow ? "Steps" : "Flows"}
    side="left"
    width={layout.leftWidth}
    hidden={layout.leftHidden}
    responsive={false}
    onhide={() => (layout = flowPanes.hide(layout, "left"))}
    onshow={() => (layout = flowPanes.show(layout, "left"))}
  >
    {#if editing && flow}
      <FlowStepsPane
        {flow}
        {index}
        {readonly}
        onSelect={select}
        onMove={(label, to) => void move(label, to)}
        onAdd={addStep}
        onDuplicate={duplicate}
        onDelete={removeStep}
        onRename={rename}
        onDeleteFlow={() => (deletingFlow = true)}
      />
    {:else}
      <FlowSidebar
        {projectId}
        selected={flowLabel}
        {readonly}
        {views}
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
    panelName={editing && flow ? "steps" : "flows"}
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
    {#if !projectModel.ready}
      <EmptyHint centered>Loading…</EmptyHint>
    {:else if flowLabel === undefined}
      <div class="flex h-full items-center justify-center p-4">
        <EmptyHint>
          {projectModel.flows.length === 0
            ? "Create a Flow to walk readers through your views."
            : "Pick a Flow on the left to play it."}
        </EmptyHint>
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
    {:else if flow === undefined}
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
    {:else if step === undefined}
      <!-- No steps yet, or a step link whose step is gone. -->
      <div class="flex h-full items-center justify-center p-4">
        <div class="card bg-base-100 border border-base-300 w-[28rem]">
          <div class="card-body" data-testid="flow-step-missing">
            <h2 class="card-title">{displayName(flow)}</h2>
            {#if steps.length === 0}
              <p>This Flow has no steps yet.</p>
            {:else}
              <p>
                This Flow has no step “{stepLabel}”. It may have been renamed or
                deleted. Pick a step to continue:
              </p>
              <ul class="menu w-full p-0 shadow-none bg-transparent">
                {#each steps as candidate, i (candidate.label)}
                  <li>
                    <a href={playHref(flow.label, candidate.label)}>
                      <span class="badge badge-ghost badge-sm">{i + 1}</span>
                      {displayName(candidate)}
                    </a>
                  </li>
                {/each}
              </ul>
            {/if}
            <div class="card-actions justify-end">
              {#if !readonly && !editing}
                <a class="btn" href={editHref(flow.label, undefined)}>Edit</a>
              {/if}
              <button type="button" class="btn" onclick={onExit}>Exit</button>
            </div>
          </div>
        </div>
      </div>
    {:else}
      <div
        class="flow-stage absolute inset-0"
        style="--flow-reveal-delay: {HIGHLIGHT_REVEAL_DELAY_MS}ms"
        class:revealing={cameraMoving}
      >
        {#if flowScene && framed}
          <DiagramSceneView
            scene={framed.scene}
            focus={framed.focus}
            viewKey={framed.viewKey}
            gridVisible
            {cinematic}
            linkNodes={canEdit}
            linkLabel={nodeLinkLabel}
            onNodeClick={canEdit ? onNodeClick : undefined}
            onEdgeClick={canEdit ? onEdgeClick : undefined}
            {onNodeHover}
            zoom={framed.zoom}
            bind:moving={cameraMoving}
            covered={cardWidth > 0
              ? {
                  width: cardWidth + 2 * CARD_MARGIN,
                  height: cardHeight + 2 * CARD_MARGIN,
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
              {#if step.view === undefined || step.view === ""}
                This step names no view.
              {:else}
                The view “{step.view}” does not exist.
              {/if}
              {#if canEdit}
                Use Change view on the right.
              {/if}
            </EmptyHint>
          </div>
        {/if}
      </div>

      <section
        bind:this={cardEl}
        bind:clientWidth={cardWidth}
        bind:clientHeight={cardHeight}
        data-testid="flow-step-panel"
        aria-label="Flow step"
        class="card bg-base-100 border border-base-300 shadow-(--shadow-overlay) absolute top-4 left-4 z-10 w-[30rem] max-w-[calc(100%-2rem)] max-h-[calc(100%-2rem)] flex flex-col"
      >
        <!-- Controls first: they stay put however long the step text is. -->
        <div
          class="border-b border-base-300 p-3 flex flex-wrap items-center gap-2"
        >
          <button
            type="button"
            class="btn btn-sm"
            disabled={index === 0}
            onclick={() => go(-1)}
            aria-keyshortcuts="ArrowLeft"
          >
            Previous
          </button>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            disabled={isLast}
            onclick={() => go(1)}
            aria-keyshortcuts="ArrowRight"
          >
            {isLast && !editing ? "Finished" : "Next"}
          </button>
          {#if !editing}
            <div class="dropdown" class:dropdown-open={allStepsOpen}>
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
                  class="dropdown-content menu border z-20 mt-1 w-96 max-w-[calc(100vw-3rem)] max-h-80 flex-nowrap overflow-y-auto"
                  aria-label="All steps"
                >
                  {#each steps as candidate, i (candidate.label)}
                    <li class="w-full min-w-0">
                      <a
                        href={playHref(flow.label, candidate.label)}
                        class="flex! w-full min-w-0 items-center gap-2"
                        title={displayName(candidate)}
                        class:menu-active={i === index}
                        aria-current={i === index ? "step" : undefined}
                        onclick={() => closeAllSteps(false)}
                      >
                        <span
                          class="w-5 shrink-0 font-mono text-xs tabular-nums text-right opacity-60"
                        >
                          {i + 1}
                        </span>
                        <span class="flex-1 min-w-0 truncate">
                          {displayName(candidate)}
                        </span>
                        {#if candidate.view}
                          <span
                            class="max-w-[40%] shrink-0 font-mono text-xs opacity-60 truncate text-right"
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
              href={playHref(flow.label, step.label)}
            >
              Done
            </a>
          {:else}
            {#if !readonly}
              <a class="btn btn-sm" href={editHref(flow.label, step.label)}>
                Edit
              </a>
            {/if}
          {/if}
        </div>
        <div class="card-body gap-3 min-h-0 overflow-y-auto">
          <div class="flex items-center justify-between gap-2 text-sm">
            <span class="truncate text-base-content/70">
              {displayName(flow)}
            </span>
            <span
              class="badge badge-ghost shrink-0"
              data-testid="flow-step-count"
            >
              Step {(index ?? 0) + 1} of {steps.length}
            </span>
          </div>
          {#if editing}
            <input
              class="input input-sm w-full font-semibold"
              aria-label="Step title"
              placeholder={step.label}
              bind:value={titleDraft}
              disabled={readonly}
              onchange={saveTitle}
              onkeydown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
            <p class="text-xs text-base-content/60">
              Link label <code>{step.label}</code>
              {#if step.view}· View: {step.view}{/if}
            </p>
            <textarea
              class="textarea textarea-sm w-full font-mono"
              aria-label="Step description (Markdown)"
              placeholder="What happens in this step (Markdown)"
              rows="6"
              bind:value={descriptionDraft}
              disabled={readonly}
              onchange={saveDescription}></textarea>
            {#if readonly}
              <p
                role="status"
                class="text-xs text-base-content/60"
                data-testid="flow-editor-readonly"
              >
                You can read this Flow, but not change it here.
              </p>
            {/if}
          {:else}
            <div>
              <h2 class="card-title" data-testid="flow-step-title">
                {displayName(step)}
              </h2>
              {#if step.view !== undefined}
                <p
                  class="text-xs text-base-content/60"
                  data-testid="flow-step-view"
                >
                  View: {step.view}
                </p>
              {/if}
            </div>
            {#if step.description}
              <Markdown content={step.description} />
            {/if}
            {#if missing.length > 0}
              <div role="status" class="alert alert-warning alert-soft text-sm">
                <div>
                  <p class="font-medium">Not shown in this view:</p>
                  <ul class="list-disc pl-4" data-testid="flow-missing-targets">
                    {#each missing as target (target.ref)}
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
    {#if threads.available && threads.sidebar && step?.view}
      <div class="absolute inset-y-0 right-0 z-20 flex">
        <ThreadsPanel
          view={step.view}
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

  {#if editing && flow && step}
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
        {targets}
        {candidates}
        view={step.view}
        {views}
        {readonly}
        onToggle={toggle}
        onClear={clear}
        onView={(label) => patchStep("change step view", { view: label })}
        zoom={zoomPreview ?? step.zoom ?? 1}
        onZoom={(value, done) => {
          zoomDragging = !done;
          if (!done) {
            zoomPreview = value;
            return;
          }
          if (value === (step?.zoom ?? 1)) {
            zoomPreview = null;
          } else {
            patchStep("change step zoom", { zoom: value });
          }
        }}
      />
    </Pane>
  {/if}
</div>

<DeleteFlowModal
  open={deletingFlow}
  name={flow ? displayName(flow) : (flowLabel ?? "")}
  steps={steps.length}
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
  .flow-stage
    :global([data-testid="diagram-edge"] path[stroke="var(--accent)"]) {
    animation:
      flow-route-in 500ms ease-out var(--flow-reveal-delay) backwards,
      flow-pulse 1.4s ease-in-out calc(var(--flow-reveal-delay) + 500ms)
        infinite;
  }
  .flow-stage
    :global([data-testid="diagram-edge"] polygon[fill="var(--accent)"]) {
    animation:
      flow-head-in 500ms ease-out var(--flow-reveal-delay) backwards,
      flow-pulse 1.4s ease-in-out calc(var(--flow-reveal-delay) + 500ms)
        infinite;
  }
  /* A highlighted connection's label: its accent outline arrives with the
     route's colour, but doesn't pulse. */
  .flow-stage
    :global(
      [data-testid="diagram-connection-label"] rect[stroke="var(--accent)"]
    ) {
    animation: flow-route-in 500ms ease-out var(--flow-reveal-delay) backwards;
  }
  .flow-stage.revealing
    :global(
      [data-testid="diagram-connection-label"] rect[stroke="var(--accent)"]
    ) {
    animation: none;
    stroke: var(--line-strong);
  }
  .flow-stage.revealing :global(.diagram-spotlight) {
    animation: none;
    opacity: 0;
  }
  .flow-stage.revealing
    :global([data-testid="diagram-edge"] path[stroke="var(--accent)"]) {
    animation: none;
    stroke: var(--line-strong);
  }
  .flow-stage.revealing
    :global([data-testid="diagram-edge"] polygon[fill="var(--accent)"]) {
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
    .flow-stage
      :global([data-testid="diagram-edge"] path[stroke="var(--accent)"]),
    .flow-stage
      :global([data-testid="diagram-edge"] polygon[fill="var(--accent)"]) {
      animation: none;
    }
  }
</style>
