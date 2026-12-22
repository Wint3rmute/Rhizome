// Everything the Flows page's edit mode changes. Each edit rewrites the Flow
// file as one undo step (`flowEditing.ts`); edits run one at a time, each on
// the file as the previous one left it.
import { tick } from "svelte";
import type { ProjectModel } from "../../../../../ProjectModel.svelte";
import type { FlowDefinition } from "../../../../../rhizome_wasm_wrapper";
import type { DiagramNode } from "../modeling/scene";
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
  type HighlightKind,
  type StepEdit,
  type StepPatch,
} from "./flowEdit";
import {
  isFlowEditInfo,
  runFlowEdit,
  stepFlowHistory,
  type FlowEditInfo,
} from "./flowEditing";
import type { FlowPlayback } from "./flowPlayback.svelte";
import { deleteFlowFile, onFlow } from "./flowSave";

export interface FlowEditInputs {
  projectId: () => string;
  projectModel: ProjectModel;
  flowLabel: () => string | undefined;
  editing: () => boolean;
  readonly: () => boolean;
  playback: FlowPlayback;
  select: (label: string | undefined) => void;
}

export class FlowEditController {
  constructor(private inputs: FlowEditInputs) {}

  private queue: Promise<unknown> = Promise.resolve();

  private get step() {
    return this.inputs.playback.step;
  }

  canEdit = $derived.by(
    () =>
      this.inputs.editing() &&
      !this.inputs.readonly() &&
      this.step !== undefined,
  );

  /**
   * Runs one edit of the Flow as one undo step. `change` gets the Flow read
   * from the file and the index of the step being edited in it (-1 when it
   * is gone), and returns the new Flow and, for step edits, the step to
   * select afterwards.
   */
  private commit(
    label: string,
    change: (current: FlowDefinition, at: number) => StepEdit | FlowDefinition,
  ): Promise<void> {
    const flowName = this.inputs.flowLabel();
    if (
      this.inputs.readonly() ||
      !this.inputs.editing() ||
      flowName === undefined
    ) {
      return Promise.resolve();
    }
    const before = this.step?.label;
    const info: FlowEditInfo = {
      kind: "flow-edit",
      flow: flowName,
      stepBefore: before,
      stepAfter: before,
    };
    const run = this.queue.then(async () => {
      const applied = await runFlowEdit(
        this.inputs.projectId(),
        this.inputs.projectModel,
        {
          label,
          flow: flowName,
          info,
          edit: onFlow((current) => {
            const at = current.steps.findIndex((step) => step.label === before);
            const result = change(current, at);
            if (!("flow" in result)) {
              return { flow: result, stepAfter: before };
            }
            return {
              flow: result.flow,
              stepAfter:
                result.index === undefined
                  ? undefined
                  : result.flow.steps[result.index]?.label,
            };
          }),
        },
      );
      if (applied && info.stepAfter !== before) {
        this.inputs.select(info.stepAfter);
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  patchStep(label: string, patch: StepPatch): void {
    void this.commit(label, (current, at) =>
      at === -1 ? current : updateStep(current, at, patch),
    );
  }

  toggle = (kind: HighlightKind, ref: string): void => {
    const on = isHighlighted(this.step, kind, ref);
    void this.commit(
      on ? `remove highlight ${ref}` : `highlight ${ref}`,
      (current, at) =>
        at === -1 ? current : toggleHighlight(current, at, kind, ref),
    );
  };

  clear = (): void => {
    void this.commit("clear highlights", (current, at) =>
      at === -1 ? current : clearHighlights(current, at),
    );
  };

  addStep = (): void => {
    void this.commit("add step", (current, at) =>
      addStepAfter(current, at === -1 ? current.steps.length - 1 : at),
    );
  };

  duplicate = (): void => {
    void this.commit("duplicate step", (current, at) =>
      at === -1 ? current : duplicateStep(current, at),
    );
  };

  removeStep = (): void => {
    void this.commit("delete step", (current, at) =>
      at === -1 ? current : deleteStep(current, at),
    );
  };

  move = async (label: string, to: number): Promise<void> => {
    // Select the moved step first, so the edit follows it.
    this.inputs.select(label);
    await tick();
    await this.commit("move step", (current, at) =>
      at === -1 ? current : moveStep(current, at, to),
    );
    await tick();
    document
      .querySelector<HTMLElement>(`[data-step-label="${CSS.escape(label)}"]`)
      ?.focus();
  };

  rename = (name: string): void => {
    void this.commit("rename Flow", (current) => renameFlow(current, name));
  };

  // ── The step's fields ────────────────────────────────────────────────────

  // Step text is saved when its field is left (or on Enter in the title), so
  // one edit of a field is one undo step, not one per key.
  titleDraft = $derived.by(() => this.step?.full_name ?? "");
  descriptionDraft = $derived.by(() => this.step?.description ?? "");

  saveTitle = (): void => {
    if (this.titleDraft.trim() === this.step?.full_name) return;
    this.patchStep("edit step title", { full_name: this.titleDraft.trim() });
  };

  saveDescription = (): void => {
    if (this.descriptionDraft === (this.step?.description ?? "")) return;
    this.patchStep("edit step description", {
      description: this.descriptionDraft,
    });
  };

  /** The zoom slider moved (`done` false: a preview only) or was let go. */
  setZoom = (value: number, done: boolean): void => {
    const playback = this.inputs.playback;
    playback.zoomDragging = !done;
    if (!done) {
      playback.zoomPreview = value;
      return;
    }
    if (value === (this.step?.zoom ?? 1)) {
      playback.zoomPreview = null;
      return;
    }
    // The preview stays until the saved step has the value.
    playback.zoomPreview = value;
    if (this.step) this.patchStep("change step zoom", { zoom: value });
  };

  // ── Canvas ───────────────────────────────────────────────────────────────

  onNodeClick = (index: number): void => {
    const ref = this.inputs.playback.model.keys[index];
    if (ref !== undefined) this.toggle("instance", ref);
  };

  onEdgeClick = (_event: MouseEvent, edge: { id: string }): void => {
    const ref = this.inputs.playback.flowScene?.edgeRefs.get(edge.id);
    if (ref !== undefined) this.toggle("connection", ref);
  };

  nodeLinkLabel = (node: DiagramNode): string => {
    const ref = this.inputs.playback.model.keys[node.index] ?? node.id;
    return isHighlighted(this.step, "instance", ref)
      ? `Remove highlight from ${ref}`
      : `Highlight ${ref}`;
  };

  // ── The Flow itself, and history ─────────────────────────────────────────

  /** Deletes the open Flow once earlier edits are in. Whether it did. */
  async deleteFlow(): Promise<boolean> {
    const flow = this.inputs.flowLabel();
    if (flow === undefined) return false;
    await this.queue;
    return runFlowEdit(this.inputs.projectId(), this.inputs.projectModel, {
      label: `delete Flow ${flow}`,
      flow,
      edit: deleteFlowFile,
    });
  }

  async stepHistory(direction: "undo" | "redo"): Promise<void> {
    await this.queue;
    const entry = await stepFlowHistory(
      this.inputs.projectId(),
      this.inputs.projectModel,
      direction,
    );
    const info: unknown = entry?.info;
    if (
      this.inputs.editing() &&
      isFlowEditInfo(info) &&
      info.flow === this.inputs.flowLabel()
    ) {
      this.inputs.select(
        direction === "undo" ? info.stepBefore : info.stepAfter,
      );
    }
  }
}
