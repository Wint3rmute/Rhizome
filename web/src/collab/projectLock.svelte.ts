// Per-project edit lock, shared reactive state (proposal 0004).
//
// One module singleton (`projectLock`), readable from any component —
// including the navbar, which lives outside the project layout and cannot
// use page-level context. Started by the project layout with the open
// project's id and server URL; browser-only mode passes a null URL and
// stays lock-free (always editable).
//
// Polling keeps the badge and the read-only flag fresh: every few seconds
// the holder re-reads `GET .../state`, and while it holds the lock it
// renews the lease with heartbeats (the server frees abandoned locks on
// its own, so a closed tab needs no goodbye).
//
// The holder is this browser's session plus this tab (proposal 0007), not
// a name: every request carries the tab id and the display name
// (./identity), and the server answers `lockedByYou` for the asking tab.
// Two tabs of one person therefore hold the project separately, and a
// rename keeps the lock.
import { getOrCreateUsername, identityHeaders } from "./identity";
import { projectParams } from "../vfs/projectId";
import { toastState } from "../ToastState.svelte";
import { projectPin } from "../history/pin.svelte";

/** How often the lock state is re-read while a project is open. */
export const LOCK_POLL_MS = 4_000;

/** Upper bound for the poll interval when the server is unreachable. */
export const LOCK_POLL_MAX_MS = 30_000;

/** How often the holder renews its lease (must stay under the 15s lease). */
export const LOCK_HEARTBEAT_MS = 10_000;

// The subset of fetch the lock client needs (declared locally so tests can
// inject a plain function, mirroring `vfs/vfsStore.ts`'s `FetchLike`).
export type LockFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export class ProjectLock {
  /** The open project, or null when no project layout is mounted. */
  projectId: string | null = $state(null);
  /** The rhizome-server origin, or null in browser-only mode. */
  serverUrl: string | null = $state(null);
  /** Our display name, for the badge's "You are …" row. */
  me: string | null = $state(null);
  /** The polled content-hash version, or null when unknown. */
  version: string | null = $state(null);
  /** Who holds the project (their display name), or null when it is free. */
  lockedBy: string | null = $state(null);
  /** Whether the holder is this tab, as the server reports it. */
  lockedByYou: boolean = $state(false);
  /** When the current lease runs out (RFC 3339), if held. */
  lockExpiresAt: string | null = $state(null);
  /**
   * The caller's role on the project (`viewer`, `editor` or `owner`), or
   * null when the server reports none (folder mode, browser-only mode).
   */
  role: string | null = $state(null);
  /**
   * The newest thread event and the newest event of any kind (database
   * mode), so a poll tells threads and activity apart from edits; null when
   * the server keeps none.
   */
  threadsCursor: number | null = $state(null);
  activityCursor: number | null = $state(null);
  /**
   * The project's new address when it was renamed or moved while open: the
   * state request follows the server's redirect, and the body names where
   * it landed. Null while the address still holds.
   */
  movedTo: string | null = $state(null);
  /** Bumped after every completed poll so followers can retry. */
  pollSeq: number = $state(0);

  /**
   * True when editors go read-only: someone else holds the project, the
   * caller is only a Viewer (they may read, never take the lock), or the
   * page shows a past revision.
   */
  readonly = $derived(
    (this.lockedBy !== null && !this.lockedByYou) ||
      this.role === "viewer" ||
      projectPin.pin !== null,
  );
  /** True when this tab holds the project. */
  holding = $derived(this.lockedBy !== null && this.lockedByYou);
  /** True while polling a server backend for a mounted project. */
  active = $derived(this.projectId !== null && this.serverUrl !== null);

  private fetchImpl: LockFetch = globalThis.fetch;
  private identity: () => Record<string, string> = identityHeaders;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pollFailures = 0;

  /**
   * Starts tracking `projectId` against `serverUrl` (null in browser-only
   * mode, which stays lock-free). Stops any previous project first.
   * `identity` names this tab to the server (tests pass their own).
   */
  start(
    projectId: string,
    serverUrl: string | null,
    fetchImpl: LockFetch = globalThis.fetch,
    identity: () => Record<string, string> = identityHeaders,
  ): void {
    this.stop();
    this.projectId = projectId;
    this.serverUrl = serverUrl;
    this.fetchImpl = fetchImpl;
    this.identity = identity;
    this.me ??= getOrCreateUsername();
    if (serverUrl === null) return;
    this.pollFailures = 0;
    void this.refresh();
    this.schedulePoll();
    this.heartbeatTimer = setInterval(
      () => void this.maybeHeartbeat(),
      LOCK_HEARTBEAT_MS,
    );
  }

  /** Stops polling and heartbeats and forgets the project. */
  stop(): void {
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    this.pollTimer = null;
    this.heartbeatTimer = null;
    this.projectId = null;
    this.serverUrl = null;
    this.version = null;
    this.lockedBy = null;
    this.lockedByYou = false;
    this.lockExpiresAt = null;
    this.role = null;
    this.threadsCursor = null;
    this.activityCursor = null;
    this.movedTo = null;
  }

  /** `<server>/api/projects/<namespace>/<slug>/<action>`. */
  private url(serverUrl: string, projectId: string, action: string): string {
    const { namespace, project } = projectParams(projectId);
    return `${serverUrl.replace(/\/+$/, "")}/api/projects/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}/${action}`;
  }

  /** Schedules the next poll, backing off while the server is unreachable. */
  private schedulePoll(): void {
    const delay = Math.min(
      LOCK_POLL_MS * 2 ** this.pollFailures,
      LOCK_POLL_MAX_MS,
    );
    this.pollTimer = setTimeout(() => void this.pollOnce(), delay);
  }

  private async pollOnce(): Promise<void> {
    this.pollTimer = null;
    const id = this.projectId;
    if (id === null) return;
    await this.refresh();
    if (this.projectId !== id) return;
    this.schedulePoll();
  }

  /** Re-reads the project's lock state. Never throws. */
  async refresh(): Promise<void> {
    try {
      await this.refreshInner();
    } finally {
      // Followers key off this to retry a busy-skipped reload: it must
      // advance even when the poll itself failed.
      if (this.projectId !== null) this.pollSeq += 1;
    }
  }

  private async refreshInner(): Promise<void> {
    const { projectId, serverUrl } = this;
    if (projectId === null || serverUrl === null) return;
    let response: Response;
    try {
      response = await this.fetchImpl(this.url(serverUrl, projectId, "state"), {
        headers: this.identity(),
      });
    } catch {
      this.notePollFailure(projectId);
      return;
    }
    // Unmounted or switched projects while the request was in flight.
    if (this.projectId !== projectId) return;
    if (response.status === 404) {
      this.version = null;
      this.role = null;
      this.lockedBy = null;
      this.lockedByYou = false;
      this.lockExpiresAt = null;
      this.pollFailures = 0;
      return;
    }
    if (!response.ok) {
      this.notePollFailure(projectId);
      return;
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      this.notePollFailure(projectId);
      return;
    }
    if (this.projectId !== projectId) return;
    const state = body as {
      version?: unknown;
      lockedBy?: unknown;
      lockedByYou?: unknown;
      lockExpiresAt?: unknown;
      role?: unknown;
      threads?: unknown;
      activity?: unknown;
      id?: unknown;
    };
    this.version =
      typeof state.version === "string" ? state.version : this.version;
    this.lockedBy = typeof state.lockedBy === "string" ? state.lockedBy : null;
    this.lockedByYou = this.lockedBy !== null && state.lockedByYou === true;
    this.lockExpiresAt =
      typeof state.lockExpiresAt === "string" ? state.lockExpiresAt : null;
    this.role = typeof state.role === "string" ? state.role : null;
    this.threadsCursor =
      typeof state.threads === "number" ? state.threads : null;
    this.activityCursor =
      typeof state.activity === "number" ? state.activity : null;
    this.movedTo =
      typeof state.id === "string" && state.id !== projectId ? state.id : null;
    this.pollFailures = 0;
  }

  /** Counts one failed poll (unless the project moved on meanwhile). */
  private notePollFailure(projectId: string): void {
    if (this.projectId !== projectId) return;
    this.pollFailures += 1;
  }

  /**
   * Best-effort goodbye for tab close: frees the project when this tab
   * holds it, so the address is reusable at once instead of waiting out the
   * lease. Fire-and-forget with `keepalive` — the lease lapses on its own if
   * the request never lands.
   */
  async release(): Promise<void> {
    const { projectId, serverUrl } = this;
    if (projectId === null || serverUrl === null) return;
    try {
      await this.fetchImpl(this.url(serverUrl, projectId, "release"), {
        method: "POST",
        headers: this.identity(),
        keepalive: true,
      });
    } catch {
      // Best effort: the lease lapses without it.
    }
  }

  /**
   * Frees the project when this client holds it, then re-reads the state so
   * the badge flips at once instead of waiting for the next poll. Anyone
   * else's live lock is left alone by the server (409); the refresh then
   * keeps showing their hold.
   */
  async unlock(): Promise<void> {
    await this.release();
    await this.refresh();
  }

  /** Renews the lease while this tab holds it. Never throws. */
  private async maybeHeartbeat(): Promise<void> {
    const { projectId, serverUrl } = this;
    if (projectId === null || serverUrl === null) return;
    if (!this.holding) return;
    let response: Response;
    try {
      response = await this.fetchImpl(
        this.url(serverUrl, projectId, "heartbeat"),
        { method: "POST", headers: this.identity() },
      );
    } catch {
      return;
    }
    if (this.projectId !== projectId) return;
    if (response.status === 409) {
      // Lost it (or it lapsed): re-read so the badge flips promptly.
      await this.refresh();
    }
  }
}

/**
 * The shared lock state. Pages, the status bar, and the navbar all read
 * this module singleton; the project layout starts it per open project.
 */
export const projectLock = new ProjectLock();

/**
 * Whether a follower tab should reload on a polled version: the version is
 * known, it moved since the follower last applied one, the follower does
 * not hold the lock itself (a holder only ever sees their own writes), and
 * the page is not in the middle of something uninterruptible. A busy page
 * skips, and the next poll retries since the version still differs.
 */
export function shouldReloadForVersion(
  applied: string | null,
  current: string | null,
  opts: { mine: boolean; busy: boolean },
): boolean {
  if (current === null || applied === null) return false;
  if (current === applied) return false;
  if (opts.mine || opts.busy) return false;
  return true;
}

/**
 * Handles a refused write: re-reads the lock state, reloads the caller, and
 * tells the user what happened. The caller passes its own reload (and, for
 * draft-holding editors, draft cleanup first): the shared cache was already
 * dropped by the store, so `reload` starts from the truth.
 *
 * A refusal because the lock was lost also flips the project read-only
 * through the refreshed state — the editor stays that way until the holder
 * lets go.
 */
export async function handleLockLost(
  reload: () => Promise<unknown>,
): Promise<void> {
  await projectLock.refresh();
  await reload();
  const holder = projectLock.lockedBy;
  toastState.show(
    holder !== null
      ? `This project is locked by ${holder} — your change was not saved`
      : "The project changed elsewhere — reloaded",
    "warning",
    8000,
  );
}
