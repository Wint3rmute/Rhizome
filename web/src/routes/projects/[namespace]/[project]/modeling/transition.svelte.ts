// Plays a scene/camera tween. The page calls `show` and forgets the easing.
// `show` is called from effects that must not subscribe to the stage state it
// writes, or opening a diagram retriggers the effect until Svelte gives up.
import { untrack } from "svelte";
import {
  advance,
  type Camera,
  emptyScene,
  frameAt,
  fadeInAt,
  fadeOutAt,
  prefersReducedMotion,
  type Tween,
} from "./blend";
import type { DiagramScene } from "./scene";
import { getTransitionMs } from "../../../../../TransitionState.svelte";

export interface ViewOverlay {
  key: string | null;
  opacity: number;
}

const OVERLAY_FADE = 0.2;

export function createDiagramTransition() {
  // Raw, not deep state: every frame replaces the whole scene and camera, and
  // nothing mutates them in place. A deep proxy would wrap every node, box
  // and port again on each frame as the canvas reads them.
  let scene = $state.raw<DiagramScene>(emptyScene());
  let camera = $state.raw<Camera>({ x: 0, y: 0, zoom: 1 });
  let settling = $state(false);
  let shown = $state(false);
  let tween: Tween | null = null;
  // Keep the outgoing view's pins until they have faded completely.
  // Retargeting starts from the opacity actually visible on screen.
  let overlay = $state.raw<ViewOverlay>({ key: null, opacity: 1 });
  let outgoing: ViewOverlay | null = null;
  let destination: string | null = null;
  let raf = 0;
  let onCamera: ((camera: Camera) => void) | undefined;

  function stop(): void {
    if (raf !== 0) cancelAnimationFrame(raf);
    raf = 0;
  }

  function publish(
    nextScene: DiagramScene,
    nextCamera: Camera,
    pushCamera: boolean,
  ): void {
    scene = nextScene;
    camera = nextCamera;
    if (pushCamera) onCamera?.(nextCamera);
  }

  function tick(now: number): void {
    if (!tween) return;
    const frame = frameAt(tween, now);
    if (outgoing) {
      const raw = (now - tween.startedAt) / tween.duration;
      overlay =
        raw < OVERLAY_FADE
          ? {
              key: outgoing.key,
              opacity: outgoing.opacity * fadeOutAt(raw, OVERLAY_FADE),
            }
          : {
              key: destination,
              opacity: frame.done ? 1 : fadeInAt(raw, OVERLAY_FADE),
            };
      if (frame.done) outgoing = null;
    }
    publish(frame.scene, frame.camera, tween.moveCamera);
    if (frame.done) {
      tween = null;
      settling = false;
      stop();
      return;
    }
    raf = requestAnimationFrame(tick);
  }

  function show(
    next: DiagramScene,
    nextCamera: Camera | null,
    opts: {
      /** The view `next` shows; left out, the one already on screen. */
      viewKey?: string | null;
      transition: boolean;
      moveCamera: boolean;
      /** Camera actually on screen. The stage's own camera is stale if the host panned or fitted without going through `show`. */
      fromCamera?: Camera;
      /** Tween length; defaults to the Settings view transition time. */
      durationMs?: number | undefined;
    },
    applyCamera?: (nextCamera: Camera) => void,
  ): void {
    onCamera = opts.moveCamera ? applyCamera : undefined;
    const now = typeof performance === "undefined" ? 0 : performance.now();
    const displayed = untrack(() =>
      tween
        ? frameAt(tween, now)
        : { scene, camera: opts.fromCamera ?? camera },
    );
    const key = opts.viewKey === undefined ? destination : opts.viewKey;
    const sameView = key === destination;
    const result = advance(
      displayed,
      { scene: next, camera: nextCamera },
      {
        transition: opts.transition,
        moveCamera: opts.moveCamera,
        sameView,
        reducedMotion: prefersReducedMotion(),
        now,
        tween,
        durationMs: opts.durationMs ?? untrack(() => getTransitionMs()),
      },
    );
    outgoing = result.settling && !sameView ? overlay : null;
    destination = key;
    if (!outgoing) overlay = { key, opacity: 1 };
    tween = result.tween;
    settling = result.settling;
    shown = true;
    publish(result.scene, result.camera, opts.moveCamera);
    stop();
    if (result.settling) raf = requestAnimationFrame(tick);
  }

  return {
    get overlay() {
      return overlay;
    },
    get scene() {
      return scene;
    },
    get camera() {
      return camera;
    },
    get settling() {
      return settling;
    },
    get shown() {
      return shown;
    },
    show,
    destroy: stop,
  };
}
