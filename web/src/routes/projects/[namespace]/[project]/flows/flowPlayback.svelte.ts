// What the Flows page shows: the open Flow, the step on screen, what that
// step's highlights resolve to, and the scene handed to the camera.
import { tick } from "svelte";
import type { ProjectModel } from "../../../../../ProjectModel.svelte";
import type { HighlightCandidate } from "./flowEdit";
import {
  buildFlowScene,
  flowModelOf,
  flowViewOf,
  missingTargets,
  resolveStep,
  stepIndexOf,
  viewLayoutsOf,
  type FlowScene,
  type ResolvedConnection,
  type ResolvedInstance,
} from "./playback";

/** What the page tells playback. Getters, so playback follows the props. */
export interface FlowPlaybackInputs {
  projectModel: ProjectModel;
  flowLabel: () => string | undefined;
  stepLabel: () => string | undefined;
  editing: () => boolean;
  /** Shows step `label` of the open Flow (the page owns the URLs). */
  select: (label: string | undefined) => void;
}

export class FlowPlayback {
  constructor(private inputs: FlowPlaybackInputs) {
    $effect(() => {
      const saved = this.step?.zoom ?? 1;
      const label = this.step?.label;
      if (label !== this.zoomPreviewStep || this.zoomPreview === saved) {
        this.zoomPreviewStep = label;
        this.zoomPreview = null;
        this.zoomDragging = false;
      }
    });

    $effect(() => {
      const next = this.flowScene
        ? {
            scene: this.flowScene.scene,
            focus: this.flowScene.focus,
            viewKey: this.step?.view ?? null,
            zoom: this.zoomDragging ? (this.step?.zoom ?? 1) : this.zoom,
          }
        : null;
      let live = true;
      void tick().then(() => {
        if (!live) return;
        if (this.cardEl) {
          this.cardWidth = this.cardEl.clientWidth;
          this.cardHeight = this.cardEl.clientHeight;
        }
        this.framed = next;
      });
      return () => {
        live = false;
      };
    });
  }

  flow = $derived.by(() =>
    this.inputs.projectModel.flows.find(
      (candidate) => candidate.label === this.inputs.flowLabel(),
    ),
  );
  steps = $derived(this.flow?.steps ?? []);
  index = $derived.by((): number | undefined => {
    if (!this.flow) return undefined;
    const found = stepIndexOf(this.flow, this.inputs.stepLabel());
    // A link to a deleted step: reading explains it, editing moves on.
    if (found === undefined && this.inputs.editing() && this.steps.length > 0) {
      return 0;
    }
    return found;
  });
  step = $derived(
    this.index === undefined ? undefined : this.steps[this.index],
  );
  isLast = $derived(
    this.index !== undefined && this.index === this.steps.length - 1,
  );

  private layouts = $derived.by(() =>
    viewLayoutsOf(this.inputs.projectModel.sources),
  );
  views = $derived([...this.layouts.keys()].sort((a, b) => a.localeCompare(b)));
  model = $derived.by(() => flowModelOf(this.inputs.projectModel.model));
  private view = $derived.by(() => {
    const layout =
      this.step?.view === undefined
        ? undefined
        : this.layouts.get(this.step.view);
    return layout === undefined
      ? undefined
      : flowViewOf(layout, this.inputs.projectModel.model);
  });
  private resolved = $derived(
    this.step && this.view
      ? resolveStep(this.step, this.model, this.view)
      : undefined,
  );
  flowScene = $derived<FlowScene | undefined>(
    this.resolved && this.view
      ? buildFlowScene(this.resolved, this.model, this.view)
      : undefined,
  );
  missing = $derived(this.resolved ? missingTargets(this.resolved) : []);

  /** Every highlight of the step, with whether the view shows it. With no
   * view to resolve against, each is listed as missing. */
  targets = $derived.by((): (ResolvedInstance | ResolvedConnection)[] => {
    if (this.resolved) {
      return [...this.resolved.instances, ...this.resolved.connections];
    }
    return [
      ...(this.step?.highlight?.instances ?? []).map(
        (ref): ResolvedInstance => ({
          kind: "instance",
          ref,
          status: "missing",
        }),
      ),
      ...(this.step?.highlight?.connections ?? []).map(
        (ref): ResolvedConnection => ({
          kind: "connection",
          ref,
          status: "missing",
        }),
      ),
    ];
  });

  /** What the step could highlight: everything in its view's system. */
  candidates = $derived.by((): HighlightCandidate[] => {
    if (!this.view) return [];
    const prefix = `${this.view.system}/`;
    return [
      ...this.model.keys
        .filter((key) => key.startsWith(prefix))
        .map((ref): HighlightCandidate => ({ kind: "instance", ref })),
      ...this.model.connections
        .map((conn) => conn.address)
        .filter((ref) => ref.startsWith(prefix))
        .map((ref): HighlightCandidate => ({ kind: "connection", ref })),
    ];
  });

  go(offset: number): void {
    if (this.index === undefined) return;
    const next = this.steps[this.index + offset];
    if (next) this.inputs.select(next.label);
  }

  // ── Camera ───────────────────────────────────────────────────────────────

  // The zoom slider's value while it moves, until the saved step has it;
  // dropped when the step changes. The camera only follows once the slider
  // is let go (`zoomDragging` false), so a drag doesn't zoom at every tick.
  zoomPreview = $state<number | null>(null);
  zoomDragging = $state(false);
  private zoomPreviewStep: string | undefined;
  /** The zoom the slider shows. */
  zoom = $derived(this.zoomPreview ?? this.step?.zoom ?? 1);

  // The step card floats over the canvas's top-left corner: the camera
  // frames the step's targets beside or below it.
  cardEl = $state<HTMLElement | null>(null);
  cardWidth = $state(0);
  cardHeight = $state(0);
  // While the camera glides, highlights wait (see the page's styles).
  cameraMoving = $state(false);

  // What the canvas shows and frames, handed over in one go: a new step's
  // card resizes right after it renders, and a camera told about the step
  // before the card's new size would glide twice (once for each). So wait
  // for the DOM, measure the card, then pass the step with its size.
  framed = $state.raw<{
    scene: FlowScene["scene"];
    focus: FlowScene["focus"];
    viewKey: string | null;
    zoom: number;
  } | null>(null);
}
