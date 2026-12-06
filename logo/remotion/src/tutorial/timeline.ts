// Turns a capture manifest into a frame timeline. The director never sets
// timings: every duration here is derived from the capture (how long the app
// took to settle) and from the narration (how long it takes to read).
import type { Box, Manifest, ManifestStep } from "./manifest";

export const FPS = 30;

/** Title card before the first step. */
const INTRO = 2 * FPS;
/** Last frame held after the final step. */
const OUTRO = 1.5 * FPS;
/** Cursor travel to the target, over the pre-action screenshot. */
const APPROACH = Math.round(0.8 * FPS);
/** Dwell: the cursor rests on the target before it clicks. */
const DWELL = 1 * FPS;
/**
 * Share of the recorded action that is played. The recorder waits for the
 * app to settle with some margin, so the second half is static; the hold on
 * the post-action screenshot covers it.
 */
const CLIP_SHARE = 0.5;
/** Comfortable subtitle reading speed (characters per second). */
const READ_CPS = 15;
const MIN_HOLD = Math.round(0.8 * FPS);

export type Point = { x: number; y: number };

export type StepTiming = {
  step: ManifestStep;
  /** Absolute start frame of the step. */
  from: number;
  approach: number;
  /** Frames the cursor rests on the target; it clicks at the end. */
  dwell: number;
  /** Frames of session video played for the action. */
  clip: number;
  /** Frames the post-action screenshot is held. */
  hold: number;
  duration: number;
  cursorFrom: Point;
  cursorTo: Point;
};

export type Timeline = {
  intro: number;
  outro: number;
  steps: StepTiming[];
  durationInFrames: number;
};

export function center(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export function buildTimeline(manifest: Manifest): Timeline {
  let cursor: Point = {
    x: manifest.viewport.width / 2,
    y: manifest.viewport.height / 2,
  };
  let from = INTRO;
  const steps: StepTiming[] = manifest.steps.map((step) => {
    const target = step.preBox ?? step.postBox;
    const cursorTo = target ? center(target) : cursor;
    const acts = step.kind !== "show";
    const approach = acts ? APPROACH : Math.round(APPROACH / 2);
    const dwell = acts ? DWELL : 0;
    const clip = acts
      ? Math.max(
          1,
          Math.round(
            ((step.settledMs - step.actionStartMs) / 1000) * FPS * CLIP_SHARE,
          ),
        )
      : 0;
    const read = Math.round((step.say.length / READ_CPS) * FPS);
    const hold = Math.max(MIN_HOLD, read - approach - dwell - clip);
    const timing: StepTiming = {
      step,
      from,
      approach,
      dwell,
      clip,
      hold,
      duration: approach + dwell + clip + hold,
      cursorFrom: cursor,
      cursorTo,
    };
    cursor = cursorTo;
    from += timing.duration;
    return timing;
  });
  return {
    intro: INTRO,
    outro: OUTRO,
    steps,
    durationInFrames: from + OUTRO,
  };
}
