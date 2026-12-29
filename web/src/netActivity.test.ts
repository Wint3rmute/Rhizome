import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACTIVITY_FADE_OUT_MS,
  ACTIVITY_INDICATOR_DELAY_MS,
  errorLabelForActiveLabel,
  isUploading,
  SAVED_DELAY_MS,
  labelForRequest,
  NetActivityTracker,
  SLOW_SAVE_MS,
  wouldLoseEdits,
} from "./netActivity";

function okResponse(): Response {
  return new Response("{}", {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function deferred<T = Response>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("labelForRequest", () => {
  it("maps tracked endpoints to labels", () => {
    expect(labelForRequest("https://x/api/projects/local/d/files", "PUT")).toBe(
      "Uploading…",
    );
    expect(
      labelForRequest("https://x/api/projects/local/d/files", "PATCH"),
    ).toBe("Uploading…");
    expect(labelForRequest("https://x/api/projects/local/d", "PATCH")).toBe(
      "Updating project…",
    );
    // A project may be called "files".
    expect(labelForRequest("https://x/api/projects/files/d", "PATCH")).toBe(
      "Updating project…",
    );
    expect(labelForRequest("https://x/api/projects", "GET")).toBe("Syncing…");
    expect(labelForRequest("https://x/api/projects/local/d/files", "GET")).toBe(
      "Syncing…",
    );
    expect(labelForRequest("https://x/api/projects/local/d/lock", "POST")).toBe(
      "Acquiring lock…",
    );
    expect(
      labelForRequest("https://x/api/projects/local/d/release", "POST"),
    ).toBe("Releasing lock…");
  });

  it("ignores background noise and unknown endpoints", () => {
    expect(
      labelForRequest("https://x/api/projects/local/d/heartbeat", "POST"),
    ).toBeNull();
    expect(labelForRequest("https://x/api/version", "GET")).toBeNull();
    expect(labelForRequest("https://x/api/projects/local/d", "GET")).toBeNull();
    expect(labelForRequest("https://x/api/unknown", "GET")).toBeNull();
    expect(labelForRequest("", "GET")).toBeNull();
  });
});

describe("errorLabelForActiveLabel", () => {
  it("maps active labels to error labels", () => {
    expect(errorLabelForActiveLabel("Uploading…")).toBe("Upload failed");
    expect(errorLabelForActiveLabel("Syncing…")).toBe("Sync failed");
    expect(errorLabelForActiveLabel("Acquiring lock…")).toBe("Lock failed");
    expect(errorLabelForActiveLabel("Releasing lock…")).toBe("Release failed");
  });

  it("falls back without corrupting unknown labels", () => {
    expect(errorLabelForActiveLabel("Weird…")).toBe("Weird failed");
    expect(errorLabelForActiveLabel("")).toBe("Request failed");
  });
});

describe("NetActivityTracker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps fast localhost ops from flickering", async () => {
    const tracker = new NetActivityTracker();
    const task = tracker.track(
      "https://x/api/projects/local/d/files",
      "GET",
      () => Promise.resolve(okResponse()),
    );
    // Settles well before the 300ms threshold.
    await task;
    expect(tracker.snapshot()).toMatchObject({
      count: 0,
      visible: false,
      fading: false,
      label: null,
    });
    await vi.advanceTimersByTimeAsync(ACTIVITY_INDICATOR_DELAY_MS + 100);
    expect(tracker.visible).toBe(false);
  });

  it("shows the label only after the delay, then fades it out", async () => {
    const tracker = new NetActivityTracker();
    const gate = deferred();
    const task = tracker.track(
      "https://x/api/projects/local/d/files",
      "GET",
      () => gate.promise,
    );
    expect(tracker.count).toBe(1);
    expect(tracker.label).toBe("Syncing…");
    expect(tracker.visible).toBe(false);

    await vi.advanceTimersByTimeAsync(ACTIVITY_INDICATOR_DELAY_MS - 1);
    expect(tracker.visible).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(tracker.visible).toBe(true);

    gate.resolve(okResponse());
    await task;
    expect(tracker.snapshot()).toMatchObject({
      count: 0,
      visible: true,
      fading: true,
      label: "Syncing…",
    });
    await vi.advanceTimersByTimeAsync(ACTIVITY_FADE_OUT_MS - 1);
    expect(tracker.visible).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(tracker.snapshot()).toMatchObject({
      visible: false,
      fading: false,
      label: null,
    });
  });

  it("cancels the fade when a new request starts", async () => {
    const tracker = new NetActivityTracker();
    const first = deferred();
    const task = tracker.track(
      "https://x/api/projects/local/d/files",
      "GET",
      () => first.promise,
    );
    await vi.advanceTimersByTimeAsync(ACTIVITY_INDICATOR_DELAY_MS);
    expect(tracker.visible).toBe(true);
    first.resolve(okResponse());
    await task;
    expect(tracker.fading).toBe(true);

    // Halfway through the fade a new upload starts: the fade is dropped.
    await vi.advanceTimersByTimeAsync(100);
    const second = deferred();
    const next = tracker.track(
      "https://x/api/projects/local/d/files",
      "PUT",
      () => second.promise,
    );
    expect(tracker.fading).toBe(false);
    expect(tracker.visible).toBe(true);
    expect(tracker.label).toBe("Uploading…");

    // The old fade timer must not hide the new request.
    await vi.advanceTimersByTimeAsync(ACTIVITY_FADE_OUT_MS);
    expect(tracker.visible).toBe(true);
    second.resolve(okResponse());
    await next;
    await vi.advanceTimersByTimeAsync(ACTIVITY_FADE_OUT_MS);
    expect(tracker.visible).toBe(false);
  });

  it("shows failed tracked requests immediately with an error style", async () => {
    const tracker = new NetActivityTracker();
    const task = tracker
      .track("https://x/api/projects/local/d/files", "GET", () =>
        Promise.reject(new TypeError("network down")),
      )
      .catch(() => undefined);
    await task;
    // Errors bypass the 300ms threshold so outages are visible.
    expect(tracker.snapshot()).toMatchObject({
      count: 0,
      visible: true,
      fading: true,
      error: "Sync failed",
    });
    await vi.advanceTimersByTimeAsync(ACTIVITY_FADE_OUT_MS);
    expect(tracker.snapshot()).toMatchObject({
      visible: false,
      error: null,
    });
  });

  it("says saving until saves have been quiet for a while", async () => {
    const tracker = new NetActivityTracker();
    const save = () =>
      tracker.track("https://x/api/projects/local/d/files", "PATCH", () =>
        Promise.resolve(new Response("{}")),
      );
    await save();
    await vi.advanceTimersByTimeAsync(SAVED_DELAY_MS - 1);
    expect(tracker.snapshot().saving).toBe(true);
    await save();
    await vi.advanceTimersByTimeAsync(SAVED_DELAY_MS - 1);
    expect(tracker.snapshot().saving).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(tracker.snapshot().saving).toBe(false);

    // A save that was not taken says so at once.
    await save();
    tracker.setUnsaved("local/d", true);
    expect(tracker.snapshot().saving).toBe(false);
  });

  it("follows a PATCH from the start to its refusal", async () => {
    const tracker = new NetActivityTracker();
    const gate = deferred();
    const task = tracker.track(
      "https://x/api/projects/local/d/files",
      "PATCH",
      () => gate.promise,
    );
    expect(isUploading(tracker.snapshot())).toBe(true);
    await vi.advanceTimersByTimeAsync(ACTIVITY_INDICATOR_DELAY_MS);
    expect(tracker.visible).toBe(true);
    gate.resolve(new Response("{}", { status: 409 }));
    await task;
    expect(isUploading(tracker.snapshot())).toBe(false);
    expect(tracker.lastFailure).toMatchObject({
      label: "Uploading…",
      status: 409,
    });
  });

  it("knows which projects have edits that were not saved", () => {
    const tracker = new NetActivityTracker();
    let heard = 0;
    tracker.subscribe(() => (heard += 1));
    tracker.setUnsaved("local/d", true);
    tracker.setUnsaved("local/d", true);
    expect(tracker.snapshot().unsaved).toEqual(["local/d"]);
    tracker.setUnsaved("local/other", false);
    tracker.setUnsaved("local/d", false);
    expect(tracker.snapshot().unsaved).toEqual([]);
    expect(heard).toBe(2);
  });

  it("leaves background noise untracked", async () => {
    const tracker = new NetActivityTracker();
    let called = 0;
    await tracker.track(
      "https://x/api/projects/local/d/heartbeat",
      "POST",
      () => {
        called += 1;
        return Promise.resolve(okResponse());
      },
    );
    await tracker.track("https://x/api/version", "GET", () => {
      called += 1;
      return Promise.resolve(okResponse());
    });
    expect(called).toBe(2);
    expect(tracker.snapshot()).toMatchObject({ count: 0, visible: false });
    await vi.advanceTimersByTimeAsync(
      ACTIVITY_INDICATOR_DELAY_MS + ACTIVITY_FADE_OUT_MS,
    );
    expect(tracker.visible).toBe(false);
  });

  it("wraps a fetch impl without changing its behavior", async () => {
    const tracker = new NetActivityTracker();
    const calls: string[] = [];
    const inner = (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === "string" ? input : (input as Request).url;
      calls.push(url);
      if (url.includes("/files")) {
        return Promise.reject(new TypeError("offline"));
      }
      return Promise.resolve(okResponse());
    };
    const fetch = tracker.wrap(inner);
    await expect(
      fetch("https://x/api/other").then((r) => r.status),
    ).resolves.toBe(200);
    expect(tracker.visible).toBe(false);
    await expect(fetch("https://x/api/projects/local/d/files")).rejects.toThrow(
      /offline/,
    );
    expect(tracker.error).toBe("Sync failed");
    expect(calls).toEqual([
      "https://x/api/other",
      "https://x/api/projects/local/d/files",
    ]);
  });

  it("hides instantly under prefers-reduced-motion", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const tracker = new NetActivityTracker();
    const gate = deferred();
    const task = tracker.track(
      "https://x/api/projects/local/d/files",
      "GET",
      () => gate.promise,
    );
    await vi.advanceTimersByTimeAsync(ACTIVITY_INDICATOR_DELAY_MS);
    expect(tracker.visible).toBe(true);
    gate.resolve(okResponse());
    await task;
    expect(tracker.snapshot()).toMatchObject({ visible: false, label: null });
  });
});

describe("NetActivityTracker details", () => {
  it("lists the requests in flight and remembers the last failure", async () => {
    let clock = 1_000;
    const tracker = new NetActivityTracker(() => clock);
    let finishUpload: (response: Response) => void = () => undefined;
    const upload = tracker.track(
      "https://x/api/projects/local/d/files",
      "PUT",
      () =>
        new Promise<Response>((resolve) => {
          finishUpload = resolve;
        }),
    );
    expect(tracker.snapshot().requests).toEqual([
      { label: "Uploading…", since: 1_000 },
    ]);
    expect(tracker.snapshot().lastFailure).toBeNull();

    // A refusal is an answer: listed as the last failure, with its status.
    clock = 2_000;
    finishUpload(new Response("locked", { status: 409 }));
    await upload;
    expect(tracker.snapshot()).toMatchObject({
      requests: [],
      error: null,
      lastFailure: { label: "Uploading…", status: 409, at: 2_000 },
    });

    // No answer at all has no status.
    clock = 3_000;
    await expect(
      tracker.track("https://x/api/projects", "GET", () =>
        Promise.reject(new TypeError("offline")),
      ),
    ).rejects.toThrow("offline");
    expect(tracker.snapshot().lastFailure).toEqual({
      label: "Syncing…",
      status: null,
      at: 3_000,
    });
  });
});

describe("wouldLoseEdits", () => {
  it("is true while the server has not taken some edits", () => {
    const tracker = new NetActivityTracker();
    expect(wouldLoseEdits(tracker.snapshot())).toBe(false);
    tracker.setUnsaved("local/drone", true);
    expect(wouldLoseEdits(tracker.snapshot())).toBe(true);
    tracker.setUnsaved("local/drone", false);
    expect(wouldLoseEdits(tracker.snapshot())).toBe(false);
  });

  it("is true for a save without an answer, not for a fresh one or a read", async () => {
    const tracker = new NetActivityTracker(() => 1_000);
    const read = deferred();
    const save = deferred();
    const url = "/api/projects/local/drone/files";
    const reading = tracker.track(url, "GET", () => read.promise);
    expect(wouldLoseEdits(tracker.snapshot(), 1_000 + SLOW_SAVE_MS)).toBe(
      false,
    );
    const saving = tracker.track(url, "PATCH", () => save.promise);
    expect(wouldLoseEdits(tracker.snapshot(), 1_000)).toBe(false);
    expect(wouldLoseEdits(tracker.snapshot(), 1_000 + SLOW_SAVE_MS)).toBe(true);
    read.resolve(okResponse());
    save.resolve(okResponse());
    await Promise.all([reading, saving]);
    expect(wouldLoseEdits(tracker.snapshot(), 1_000 + SLOW_SAVE_MS)).toBe(
      false,
    );
  });
});
