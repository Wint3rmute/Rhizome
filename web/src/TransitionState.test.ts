import { describe, expect, it } from "vitest";
import {
  getTransitionMs,
  getUndoTransitionMs,
  resetTransitionMs,
  resetUndoTransitionMs,
  setTransitionMs,
  setUndoTransitionMs,
} from "./TransitionState.svelte";
import {
  TRANSITION_MS_DEFAULT,
  UNDO_TRANSITION_MS_DEFAULT,
} from "./transitionSetting";

describe("TransitionState", () => {
  it("defaults to the standard tween length", () => {
    resetTransitionMs();
    expect(getTransitionMs()).toBe(TRANSITION_MS_DEFAULT);
  });

  it("round-trips through the setter and clamps out-of-range values", () => {
    setTransitionMs(1200);
    expect(getTransitionMs()).toBe(1200);

    setTransitionMs(9999);
    expect(getTransitionMs()).toBe(3000);

    setTransitionMs(-5);
    expect(getTransitionMs()).toBe(0);

    resetTransitionMs();
    expect(getTransitionMs()).toBe(TRANSITION_MS_DEFAULT);
  });

  it("keeps the undo/redo duration separate from the view switch's", () => {
    resetTransitionMs();
    resetUndoTransitionMs();
    expect(getUndoTransitionMs()).toBe(UNDO_TRANSITION_MS_DEFAULT);

    setTransitionMs(1200);
    expect(getUndoTransitionMs()).toBe(UNDO_TRANSITION_MS_DEFAULT);

    setUndoTransitionMs(80);
    expect(getUndoTransitionMs()).toBe(80);
    expect(getTransitionMs()).toBe(1200);

    resetUndoTransitionMs();
    resetTransitionMs();
  });
});
