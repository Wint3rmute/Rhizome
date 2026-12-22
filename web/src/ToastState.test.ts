import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ToastLevel, ToastState } from "./ToastState.svelte";

describe("ToastState", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(["info", "warning", "error", "success"] satisfies ToastLevel[])(
    "adds a %s toast",
    (level) => {
      const state = new ToastState();

      const id = state.show("Something happened", level);

      expect(state.toasts).toEqual([
        { id, message: "Something happened", level },
      ]);
    },
  );

  it("automatically dismisses a toast after its timeout", () => {
    const state = new ToastState();
    state.show("Temporary", "info", 2_000);

    vi.advanceTimersByTime(1_999);
    expect(state.toasts).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(state.toasts).toHaveLength(0);
  });

  it("dismisses a toast explicitly and cancels its timeout", () => {
    const state = new ToastState();
    const id = state.show("Dismiss me", "info", 2_000);

    state.dismiss(id);
    expect(state.toasts).toHaveLength(0);

    vi.advanceTimersByTime(2_000);
    expect(state.toasts).toHaveLength(0);
  });

  it("uses the default timeout when none is provided", () => {
    const state = new ToastState();
    state.show("Default timeout");

    vi.advanceTimersByTime(4_999);
    expect(state.toasts).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(state.toasts).toHaveLength(0);
  });

  // Toast README: info and success leave on their own; warnings and errors
  // report something the user has to act on, so they stay until dismissed.
  it.each(["warning", "error"] satisfies ToastLevel[])(
    "keeps a %s toast until it is dismissed",
    (level) => {
      const state = new ToastState();
      const id = state.show("Needs attention", level);

      vi.advanceTimersByTime(60 * 60 * 1_000);
      expect(state.toasts).toHaveLength(1);

      state.dismiss(id);
      expect(state.toasts).toHaveLength(0);
    },
  );

  it("shows at most three toasts, dropping the oldest", () => {
    const state = new ToastState();
    const first = state.show("One", "error");
    state.show("Two", "warning");
    state.show("Three", "info");
    state.show("Four", "success");

    expect(state.toasts.map((t) => t.message)).toEqual([
      "Two",
      "Three",
      "Four",
    ]);
    expect(state.toasts.some((t) => t.id === first)).toBe(false);
  });

  it("keeps a toast with an action until it is done or dismissed", async () => {
    const state = new ToastState();
    let done = false;
    const run = vi.fn(() => Promise.resolve(done));
    const id = state.show("Edits set aside", "info", 1_000, {
      label: "Save them",
      run,
    });
    for (const text of ["One", "Two", "Three"]) state.show(text, "error");
    vi.advanceTimersByTime(60_000);
    expect(state.toasts.map((t) => t.message)).toEqual([
      "Edits set aside",
      "Two",
      "Three",
    ]);
    // Cancelled halfway: still there to try again.
    await state.act(id);
    expect(state.toasts[0]?.id).toBe(id);
    done = true;
    await state.act(id);
    expect(run).toHaveBeenCalledTimes(2);
    expect(state.toasts.some((t) => t.id === id)).toBe(false);
  });

  it("cancels the timeout of a toast dropped for space", () => {
    const state = new ToastState();
    state.show("One", "info", 2_000);
    state.show("Two", "error");
    state.show("Three", "error");
    state.show("Four", "error");

    // "One" is gone already; its timer firing must not remove anything else.
    vi.advanceTimersByTime(2_000);
    expect(state.toasts.map((t) => t.message)).toEqual([
      "Two",
      "Three",
      "Four",
    ]);
  });
});
