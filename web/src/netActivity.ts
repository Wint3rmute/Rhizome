// Network activity tracking for the bottom-bar widget.
//
// A pure module (no Svelte runes) exposing a `fetch`-compatible wrapper that
// counts in-flight tracked requests and reports the current label. The
// network call sites (`vfs/serverStore.ts`, `projectLock.svelte.ts`,
// `buildInfo.ts`) inject the shared `trackedFetch` as their `fetchImpl` —
// their logic stays untouched; only the transport is wrapped.
//
// Tracked ops (per-endpoint label map):
//   PUT, PATCH …/files → Uploading…
//   PATCH /api/projects/<namespace>/<project> → Updating project… (its name)
//   GET …/files      → Syncing… (loading a project, and follower reloads)
//   GET /api/projects → Syncing… (the project list)
//   POST …/lock      → Acquiring lock…
//   POST …/release   → Releasing lock…
// Background noise (never tracked, never displayed):
//   /api/version. Live notices (and lease renewals) go over the
//   socket (`collab/projectLock.svelte.ts`), not fetch.
// Everything else is untracked too (corrupt-free defaults: unknown
// endpoints never light the widget).
//
// Display rules live here so unit tests can pin them with fake timers:
// - show only if a tracked request stays in flight longer than
//   ACTIVITY_INDICATOR_DELAY_MS (fast localhost ops never flicker);
// - when the last request settles, keep the final label and fade for
//   ACTIVITY_FADE_OUT_MS instead of hiding at once; a new request cancels
//   the fade;
// - a rejected tracked request (e.g. offline) shows an error label
//   immediately (bypassing the delay) with the same fade;
// - under `prefers-reduced-motion` the fade is skipped (instant hide).

/** Show the indicator only if a request stays in flight longer than this. */
export const ACTIVITY_INDICATOR_DELAY_MS = 300;

/** Fade-out length once the last tracked request settles (~500ms). */
export const ACTIVITY_FADE_OUT_MS = 500;

/** The bar says "Saved" only once no save has run for this long, so that it
 * does not flip back and forth between saves made in quick succession. */
export const SAVED_DELAY_MS = 1_000;

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

const LABEL_UPLOADING = "Uploading…";
const LABEL_UPDATING = "Updating project…";
const LABEL_SYNCING = "Syncing…";
const LABEL_ACQUIRING = "Acquiring lock…";
const LABEL_RELEASING = "Releasing lock…";

const ERROR_LABELS: Record<string, string> = {
  [LABEL_UPLOADING]: "Upload failed",
  [LABEL_UPDATING]: "Project update failed",
  [LABEL_SYNCING]: "Sync failed",
  [LABEL_ACQUIRING]: "Lock failed",
  [LABEL_RELEASING]: "Release failed",
};

/** Every label a request can put in the widget, failed ones included. */
export const ACTIVITY_LABELS: readonly string[] =
  Object.entries(ERROR_LABELS).flat();

/** Error label for a failed active label (falls back to a generic form). */
export function errorLabelForActiveLabel(activeLabel: string): string {
  const mapped = ERROR_LABELS[activeLabel];
  if (mapped !== undefined) return mapped;
  const stripped = activeLabel.replace(/…+$/, "").trim();
  return stripped === "" ? "Request failed" : `${stripped} failed`;
}

function requestUrlAndMethod(
  input: RequestInfo | URL,
  init?: RequestInit,
): { url: string; method: string } {
  if (typeof input === "string") {
    return { url: input, method: (init?.method ?? "GET").toUpperCase() };
  }
  if (input instanceof URL) {
    return { url: input.href, method: (init?.method ?? "GET").toUpperCase() };
  }
  const method = init?.method ?? input.method;
  return { url: input.url, method: method.toUpperCase() };
}

function hasPathSegment(
  url: string,
  segment: "/files" | "/lock" | "/release",
): boolean {
  // Matches the segment at the end of the path (before ?/# or end).
  const q = url.split("?")[0]?.split("#")[0] ?? url;
  return (
    q.endsWith(segment) ||
    q.includes(`${segment}?`) ||
    q.includes(`${segment}#`)
  );
}

/** Whether `url` is one project itself, `/api/projects/<ns>/<slug>`. */
function isProject(url: string): boolean {
  const q = url.split("?")[0]?.split("#")[0] ?? url;
  return /\/api\/projects\/[^/]+\/[^/]+$/.test(q);
}

/** Whether `activity` has a save of project files on its way. */
export function isUploading(activity: NetActivitySnapshot): boolean {
  return activity.requests.some((r) => r.label === LABEL_UPLOADING);
}

/** A save on its way for longer than this may not make it. */
export const SLOW_SAVE_MS = 3_000;

/**
 * Whether closing the page now would lose edits: the server did not take
 * some, or has had one for `SLOW_SAVE_MS` without an answer (later edits
 * wait behind it). A save that just went out is left to the page's own
 * closing (vfs/unloading.ts), so ordinary use never asks.
 */
export function wouldLoseEdits(
  activity: NetActivitySnapshot,
  now: number = Date.now(),
): boolean {
  return (
    activity.unsaved.length > 0 ||
    activity.requests.some(
      (r) => r.label === LABEL_UPLOADING && now - r.since >= SLOW_SAVE_MS,
    )
  );
}

/** Whether `url` is the project list, `GET /api/projects` (no project). */
function isProjectList(url: string): boolean {
  const q = url.split("?")[0]?.split("#")[0] ?? url;
  return q.endsWith("/api/projects") || q.endsWith("/api/projects/");
}

/**
 * Active label for a request, or null when it is background noise that must
 * never light the widget (/api/version, unknown).
 */
export function labelForRequest(url: string, method: string): string | null {
  const upper = method.toUpperCase();
  if (url.includes("/api/version")) return null;

  if ((upper === "PUT" || upper === "PATCH") && hasPathSegment(url, "/files"))
    return LABEL_UPLOADING;
  if (upper === "PATCH" && isProject(url)) return LABEL_UPDATING;
  if (upper === "GET" && url.includes("/files")) return LABEL_SYNCING;
  if (upper === "GET" && isProjectList(url)) return LABEL_SYNCING;
  if (upper === "POST" && hasPathSegment(url, "/lock")) return LABEL_ACQUIRING;
  if (upper === "POST" && hasPathSegment(url, "/release"))
    return LABEL_RELEASING;
  return null;
}

/** One tracked request in flight, for the details popup. */
export interface NetRequest {
  label: string;
  /** When it started (ms since the epoch). */
  since: number;
}

/** The last tracked request that failed, for the details popup. */
export interface NetFailure {
  label: string;
  /** The HTTP status, or null when no answer came (offline). */
  status: number | null;
  /** When it failed (ms since the epoch). */
  at: number;
}

/** Snapshot the widget renders from (plain data, no Svelte dependency). */
export interface NetActivitySnapshot {
  /** Tracked requests currently in flight. */
  count: number;
  /** Active label (last started), or the final label while fading. */
  label: string | null;
  /** Error label when the last settle was a failure, else null. */
  error: string | null;
  /** True once the delay elapsed (or on error) until the fade completes. */
  visible: boolean;
  /** True while the settled label is fading out. */
  fading: boolean;
  /** The tracked requests in flight, oldest first. */
  requests: NetRequest[];
  /** The last tracked request that failed, if any. */
  lastFailure: NetFailure | null;
  /** The projects whose last edits the server did not take (see
   * `setUnsaved`). */
  unsaved: string[];
  /** A save is in flight, or one ended less than `SAVED_DELAY_MS` ago without
   * the pill having shown it. */
  saving: boolean;
}

function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Pure activity tracker. Pair with `wrap(inner)` for a fetch-compatible
 * wrapper, or drive directly via `track(url, method, task)` in tests.
 */
export class NetActivityTracker {
  count = 0;
  label: string | null = null;
  error: string | null = null;
  visible = false;
  fading = false;
  requests: NetRequest[] = [];
  lastFailure: NetFailure | null = null;
  unsaved: string[] = [];
  saving = false;

  constructor(private readonly now: () => number = Date.now) {}

  private showTimer: ReturnType<typeof setTimeout> | null = null;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private savedTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  snapshot(): NetActivitySnapshot {
    return {
      count: this.count,
      label: this.label,
      error: this.error,
      visible: this.visible,
      fading: this.fading,
      requests: [...this.requests],
      lastFailure: this.lastFailure,
      unsaved: [...this.unsaved],
      saving: this.saving,
    };
  }

  reset(): void {
    if (this.showTimer !== null) {
      clearTimeout(this.showTimer);
      this.showTimer = null;
    }
    if (this.fadeTimer !== null) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    this.count = 0;
    this.label = null;
    this.error = null;
    this.visible = false;
    this.fading = false;
    this.requests = [];
    this.lastFailure = null;
    this.unsaved = [];
    this.endSaving();
    this.emit();
  }

  /**
   * Whether `projectId` has edits the server did not take. The project store
   * tells: one failed request does not say what became of the edit.
   */
  setUnsaved(projectId: string, unsaved: boolean): void {
    if (this.unsaved.includes(projectId) === unsaved) return;
    this.unsaved = this.unsaved.filter((id) => id !== projectId);
    if (unsaved) this.unsaved.push(projectId);
    // A refused save must not read as still being saved.
    if (unsaved && !isUploading(this.snapshot())) this.endSaving();
    this.emit();
  }

  /** Fetch-compatible wrapper around `inner` sharing this tracker's state. */
  wrap(inner: FetchLike): FetchLike {
    return (input, init) => {
      const { url, method } = requestUrlAndMethod(input, init);
      return this.track(url, method, () => inner(input, init));
    };
  }

  async track<T>(
    url: string,
    method: string,
    task: () => Promise<T>,
  ): Promise<T> {
    const label = labelForRequest(url, method);
    if (label === null) return task();

    const request: NetRequest = { label, since: this.now() };
    this.requests = [...this.requests, request];
    this.count += 1;
    this.label = label;
    this.error = null;
    if (this.fadeTimer !== null) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    this.fading = false;
    if (label === LABEL_UPLOADING) {
      this.endSaving();
      this.saving = true;
    }
    if (!this.visible && this.showTimer === null) {
      this.showTimer = setTimeout(() => {
        this.showTimer = null;
        if (this.count > 0) {
          this.visible = true;
          this.emit();
        }
      }, ACTIVITY_INDICATOR_DELAY_MS);
    }
    this.emit();
    const done = (): void => {
      this.requests = this.requests.filter((r) => r !== request);
    };
    try {
      const result = await task();
      done();
      // An answer that refuses (a 409 from the lock, a 500) is not a
      // network failure, so the pill stays calm; the popup still lists it.
      if (result instanceof Response && !result.ok) {
        this.lastFailure = { label, status: result.status, at: this.now() };
      }
      this.settle(false, label);
      return result;
    } catch (error) {
      done();
      this.lastFailure = { label, status: null, at: this.now() };
      this.settle(true, label);
      throw error;
    }
  }

  private endSaving(): void {
    if (this.savedTimer !== null) {
      clearTimeout(this.savedTimer);
      this.savedTimer = null;
    }
    this.saving = false;
  }

  /** After the last save settled: hold "Saving…" for a moment, unless the
   * pill is showing and will say how it went. */
  private holdSaving(isError: boolean): void {
    if (!this.saving || isUploading(this.snapshot())) return;
    if (isError || this.visible) {
      this.endSaving();
      return;
    }
    this.savedTimer = setTimeout(() => {
      this.endSaving();
      this.emit();
    }, SAVED_DELAY_MS);
  }

  private settle(isError: boolean, label: string): void {
    this.count = Math.max(0, this.count - 1);
    if (label === LABEL_UPLOADING) this.holdSaving(isError);
    if (this.count > 0) {
      if (isError) {
        if (this.showTimer !== null) {
          clearTimeout(this.showTimer);
          this.showTimer = null;
        }
        this.error = errorLabelForActiveLabel(label);
        this.visible = true;
      }
      this.emit();
      return;
    }
    if (isError) {
      if (this.showTimer !== null) {
        clearTimeout(this.showTimer);
        this.showTimer = null;
      }
      this.error = errorLabelForActiveLabel(label);
      this.label = label;
      this.visible = true;
      this.fading = true;
      this.emit();
      this.beginFade();
      return;
    }
    if (!this.visible) {
      if (this.showTimer !== null) {
        clearTimeout(this.showTimer);
        this.showTimer = null;
      }
      this.label = null;
      this.error = null;
      this.fading = false;
      this.emit();
      return;
    }
    this.fading = true;
    this.emit();
    this.beginFade();
  }

  private beginFade(): void {
    if (this.fadeTimer !== null) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    if (prefersReducedMotion()) {
      this.visible = false;
      this.fading = false;
      this.label = null;
      this.error = null;
      this.emit();
      return;
    }
    this.fadeTimer = setTimeout(() => {
      this.fadeTimer = null;
      if (this.count === 0) {
        this.visible = false;
        this.fading = false;
        this.label = null;
        this.error = null;
        this.emit();
      }
    }, ACTIVITY_FADE_OUT_MS);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

/** App-wide tracker: every wrapped call site reports to the same widget. */
export const netActivity = new NetActivityTracker();

/** Shared wrapped transport (uses the live `globalThis.fetch` per call). */
export const trackedFetch: FetchLike = (input, init) => {
  const { url, method } = requestUrlAndMethod(input, init);
  return netActivity.track(url, method, () => globalThis.fetch(input, init));
};
