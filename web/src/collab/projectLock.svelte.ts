// Per-project edit lock and live project state, shared reactive state
// (proposals 0004 and 0007, Live sync).
//
// One module singleton (`projectLock`), readable from any component —
// including the navbar, which lives outside the project layout and cannot
// use page-level context. Started by the project layout with the open
// project's id and server URL; browser-only mode passes a null URL and
// stays lock-free (always editable).
//
// The server pushes what changes over one WebSocket per tab
// (`GET /api/live`, see `crates/rhizome-server/src/live_api.rs`): this tab
// subscribes to the open project and gets its full state at once, then a
// message whenever a save makes a new version, the lock changes hands, or
// the project moves, is deleted or stops being visible, and the newest
// thread and activity events whenever a comment or the feed changes. Every
// page follows
// the fields below, so none of them talk to the socket themselves. A
// dropped socket reconnects with backoff, and the state it gets on
// resubscribing catches the tab up.
//
// The tab also tells the server what it shows (`setView`) and whether it
// is in the background, and gets back who else has the project open
// (`viewers`, one entry per person, never this tab's own).
//
// The same socket carries the signed-in account's unread notification
// count (`unread`), for the navbar's bell, which keeps the socket open
// through `watchInbox` also when no project is open.
//
// While this tab holds the lock, the server renews its lease for as long
// as the socket is open: the tab sends no heartbeats. A closed tab's socket
// closes with it and the lease lapses on its own; a socket that drops and
// reconnects within the lease keeps the lock.
//
// The holder is this browser's session plus this tab (proposal 0007), not
// a name: every request carries the tab id and the display name
// (./identity), and the server answers `lockedByYou` for the asking tab.
// Two tabs of one person therefore hold the project separately, and a
// rename keeps the lock.
import { getOrCreateUsername, identityHeaders, TAB_HEADER } from "./identity";
import { projectParams } from "../vfs/projectId";
import { toastState } from "../ToastState.svelte";
import { projectPin } from "../history/pin.svelte";
import { liveUrl } from "./liveUrl";
import { liveStatus, type LiveStatusTracker } from "../liveStatus";
import { escapeMarkdown } from "../components/markdownRenderer";

/** The first reconnect waits about this long; each failure doubles it. */
export const LIVE_RECONNECT_MS = 1_000;

/** Upper bound for the reconnect delay while the server is unreachable. */
export const LIVE_RECONNECT_MAX_MS = 30_000;

/** A hidden tab closes its socket after this long, so the server can idle. */
export const LIVE_HIDDEN_CLOSE_MS = 5 * 60_000;

/**
 * The socket closes once no project was followed (and no inbox watched) for
 * this long.
 */
export const LIVE_IDLE_CLOSE_MS = 10_000;

/**
 * An attempt that neither opens nor fails within this long is given up and
 * retried (a proxy can hold an upgrade it does not forward).
 */
export const LIVE_CONNECT_TIMEOUT_MS = 10_000;

/**
 * The close code of a socket whose session ended (signed out in another tab,
 * account deactivated): reconnecting at once tells who this tab is now.
 */
export const LIVE_SIGNED_OUT = 4401;

/**
 * Someone who takes the lock again within this long of letting go is not
 * announced again: an AI's lock lapses between its edits, and one
 * notification per edit would be noise.
 */
export const LOCK_NOTICE_QUIET_MS = 5 * 60_000;

/** How long `refresh()` waits for the state it asked for. */
export const LIVE_REFRESH_TIMEOUT_MS = 3_000;

// The subset of fetch the lock client needs (declared locally so tests can
// inject a plain function, mirroring `vfs/vfsStore.ts`'s `FetchLike`).
export type LockFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

/** The subset of `WebSocket` the client uses, so tests can fake it. */
export interface LiveSocket {
  send(data: string): void;
  close(): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
}

/** Opens a socket to `url` (a `ws:` or `wss:` address). */
export type LiveConnect = (url: string) => LiveSocket;

/** Where the live connection stands. */
export type LiveStatus = "off" | "connecting" | "open" | "reconnecting";

/** Whether this tab is in the background. */
function isHidden(): boolean {
  return (
    typeof document !== "undefined" && document.visibilityState === "hidden"
  );
}

const browserSocket: LiveConnect = (url) =>
  new WebSocket(url) as unknown as LiveSocket;

/** Someone else viewing the open project, as the server reports them. */
export interface ProjectViewer {
  /** Their display name. */
  name: string;
  /** Whether their account is a guest's. */
  guest: boolean;
  /** What one of their tabs shows (`Modeling › drone.hcl`), if known. */
  view: string | null;
  /** Whether all their tabs are in the background. */
  hidden: boolean;
  /** Whether they hold the project's lock. */
  holding: boolean;
}

/** The viewers in a `presence` message, skipping malformed entries. */
function parseViewers(raw: unknown): ProjectViewer[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { name, guest, view, hidden, holding } = entry as Record<
      string,
      unknown
    >;
    if (typeof name !== "string") return [];
    return [
      {
        name,
        guest: guest === true,
        view: typeof view === "string" ? view : null,
        hidden: hidden === true,
        holding: holding === true,
      },
    ];
  });
}

/** One message from the server, as far as the client reads it. */
interface LiveMessage {
  type?: unknown;
  project?: unknown;
  session?: unknown;
  account?: unknown;
  version?: unknown;
  yours?: unknown;
  lockedBy?: unknown;
  lockedByYou?: unknown;
  lockExpiresAt?: unknown;
  role?: unknown;
  threads?: unknown;
  activity?: unknown;
  to?: unknown;
  unread?: unknown;
  viewers?: unknown;
  previous?: unknown;
  paths?: unknown;
}

/** A save made elsewhere, as `onRemoteSave` hears of it. */
export interface RemoteSaveNotice {
  version: string;
  /** The version it replaced, when it named its files. */
  previous?: string;
  /** The files it changed or deleted. */
  paths?: string[];
}

/** The project's head moved, as a message told it. */
interface HeadChange {
  version: string;
  /** Whether the server recognised this tab as the one that saved. */
  yours: boolean;
  /** The save, when the message was about one. */
  save?: RemoteSaveNotice;
}

export class ProjectLock {
  /** The open project, or null when no project layout is mounted. */
  projectId: string | null = $state(null);
  /** The rhizome-server origin, or null in browser-only mode. */
  serverUrl: string | null = $state(null);
  /** Our display name, for the badge's "You are …" row. */
  me: string | null = $state(null);
  /** The project's content-hash version, or null when unknown. */
  version: string | null = $state(null);
  /**
   * Counts the changes of the open project that this tab did not make. The
   * shared model reads the project again when this moved since it last did
   * (`ProjectModel.catchUp`), whoever holds the lock: in folder mode another
   * program can change the files at any time.
   */
  remoteChanges = $state(0);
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
   * mode), so threads and activity are told apart from edits; null when the
   * server keeps none.
   */
  threadsCursor: number | null = $state(null);
  activityCursor: number | null = $state(null);
  /**
   * The project's new address when it was renamed or moved while open.
   * Null while the address still holds.
   */
  movedTo: string | null = $state(null);
  /** Who else has the open project open, one entry per person. */
  viewers: ProjectViewer[] = $state([]);
  /** Set once the open project was deleted while open. */
  deleted = $state(false);
  /**
   * Set when the server says this tab may not see the project (any more):
   * unknown, or access taken away.
   */
  unavailable = $state(false);
  /**
   * The signed-in account's unread notifications, as the socket last told
   * it; null before it did, or without an account.
   */
  unread: number | null = $state(null);
  /** Refused writes whose pages are still reloading (`handleLockLost`). */
  private recoveries = $state(0);
  /**
   * True from a refused write until the page shows the server's state again.
   * What the editors hold meanwhile is based on the old state, so they stay
   * read-only and drop the writes they have waiting.
   */
  recovering = $derived(this.recoveries > 0);
  /** Where the live connection stands. */
  status: LiveStatus = $state("off");
  /** Failed connection attempts in a row (0 while connected). */
  reconnectAttempt = $state(0);

  /**
   * True when editors go read-only: someone else holds the project, the
   * caller is only a Viewer (they may read, never take the lock), the page
   * shows a past revision, or a refused write is being recovered from.
   */
  readonly = $derived(
    (this.lockedBy !== null && !this.lockedByYou) ||
      this.recovering ||
      this.role === "viewer" ||
      projectPin.pin !== null,
  );
  /** True when this tab holds the project. */
  holding = $derived(this.lockedBy !== null && this.lockedByYou);
  /** True while following a server backend for a mounted project. */
  active = $derived(this.projectId !== null && this.serverUrl !== null);

  /**
   * Where the connection's state is reported, for the bottom bar's
   * indicator (tests pass their own).
   */
  constructor(private readonly live: LiveStatusTracker = liveStatus) {}

  private fetchImpl: LockFetch = globalThis.fetch;
  private identity: () => Record<string, string> = identityHeaders;
  private connect: LiveConnect = browserSocket;
  private socket: LiveSocket | null = null;
  /** The server URL the socket is open to. */
  private socketServer: string | null = null;
  /** Whether the socket came with a session cookie (see `welcome`). */
  private socketSession = true;
  /**
   * The handle of the account the socket belongs to, null for none, or
   * undefined before the server said (or when it has no accounts).
   */
  private socketAccount: string | null | undefined = undefined;
  /** Told whose account a new socket belongs to. */
  onAccount: ((handle: string | null) => void) | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  /** Closed on purpose (idle, hidden tab): reconnect only when needed. */
  private parked = false;
  private visibilityListener: (() => void) | null = null;
  private pageHideListener: (() => void) | null = null;
  private pageShowListener: (() => void) | null = null;
  /** Callers of `refresh()` waiting for the next state. */
  private waiting: (() => void)[] = [];
  /** This tab's saves in flight, by project (not reactive: nothing shows it). */
  private saving: Record<string, number> = {};
  /**
   * The version this tab's last save of the open project made, until someone
   * else changes the project. A version is a hash of the files in folder
   * mode, so one that comes back later may be someone else's undo.
   */
  private ownVersion: string | null = null;
  /**
   * What happened to the project while a save of ours was on its way. The
   * server's folder watch can see our save before the server announces it as
   * ours, and a socket without a session never hears that it is, so whose
   * change it was is only clear once the save is answered.
   */
  private undecided: HeadChange[] = [];
  /** The versions our saves made since `undecided` was last empty. */
  private answered: string[] = [];
  /**
   * Told of every save of the open project made elsewhere, before the
   * version changes (which reloads the pages): the server store uses it
   * to fetch only the files that save changed.
   */
  onRemoteSave: ((projectId: string, save: RemoteSaveNotice) => void) | null =
    null;
  /**
   * Told when someone else (a person, another tab or an MCP client) takes the
   * open project's lock. Not told of a lock already held when the project
   * opens, nor of one taken again within `LOCK_NOTICE_QUIET_MS`.
   */
  onLockedElsewhere: ((holder: string) => void) | null = null;
  /** Whether the server has said who holds the open project. */
  private lockKnown = false;
  /** When each other holder was last known to hold the open project. */
  private seenHolding: Record<string, number> = {};
  /** A project this tab is renaming or deleting itself, if any. */
  private ownMove: string | null = null;
  /**
   * What this tab shows of `project`, as its other viewers see it (see
   * `setView`).
   */
  private view: { project: string; label: string | null } | null = null;
  /** How many components watch the inbox (see `watchInbox`). */
  private inboxWatchers = 0;
  /** The server the inbox is watched on. */
  private inboxServer: string | null = null;

  /**
   * Starts tracking `projectId` against `serverUrl` (null in browser-only
   * mode, which stays lock-free). Stops any previous project first, but
   * keeps the socket: switching projects only resubscribes. `identity`
   * names this tab to the server and `connect` opens the socket (tests
   * pass their own).
   */
  start(
    projectId: string,
    serverUrl: string | null,
    fetchImpl: LockFetch = globalThis.fetch,
    identity: () => Record<string, string> = identityHeaders,
    connect: LiveConnect = browserSocket,
  ): void {
    this.stop();
    this.projectId = projectId;
    this.serverUrl = serverUrl;
    this.fetchImpl = fetchImpl;
    this.identity = identity;
    this.connect = connect;
    this.me ??= getOrCreateUsername();
    if (serverUrl === null) return;
    this.clearTimer("idle");
    this.watchVisibility();
    if (this.socket !== null && this.socketServer === serverUrl) {
      if (this.status === "open") this.subscribe(projectId);
    } else {
      this.closeSocket();
      this.open();
    }
  }

  /**
   * Stops following the project and forgets it. The socket stays open for
   * a moment, so the next project opened reuses it.
   */
  stop(): void {
    if (this.projectId !== null && this.status === "open") {
      this.post({ type: "unsubscribe", project: this.projectId });
      this.live.following([]);
    }
    this.projectId = null;
    this.serverUrl = null;
    this.scheduleIdleClose();
    this.clearState();
    this.wake();
  }

  /**
   * Keeps the socket open for the account's unread count (`unread`) until
   * the returned function is called, also while no project is open.
   * `connect` opens the socket (tests pass their own).
   */
  watchInbox(
    serverUrl: string,
    connect: LiveConnect = browserSocket,
  ): () => void {
    this.inboxWatchers += 1;
    this.inboxServer = serverUrl;
    if (this.socket === null && this.serverUrl === null) {
      this.connect = connect;
      this.clearTimer("idle");
      this.watchVisibility();
      this.open();
    }
    let watching = true;
    return () => {
      if (!watching) return;
      watching = false;
      this.inboxWatchers -= 1;
      this.scheduleIdleClose();
    };
  }

  /** Where the socket goes: the open project's server, or the inbox's. */
  private target(): string | null {
    return this.serverUrl ?? (this.inboxWatchers > 0 ? this.inboxServer : null);
  }

  /** Closes the socket after a while once nothing needs it any more. */
  private scheduleIdleClose(): void {
    if (this.socket === null || this.target() !== null) return;
    this.clearTimer("idle");
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.target() === null) this.shutDown();
    }, LIVE_IDLE_CLOSE_MS);
  }

  /** Closes the socket for good and drops every timer and listener. */
  shutDown(): void {
    this.closeSocket();
    for (const timer of ["idle", "hidden", "reconnect"] as const) {
      this.clearTimer(timer);
    }
    if (this.visibilityListener !== null && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityListener);
    }
    this.visibilityListener = null;
    if (typeof window !== "undefined") {
      if (this.pageHideListener !== null)
        window.removeEventListener("pagehide", this.pageHideListener);
      if (this.pageShowListener !== null)
        window.removeEventListener("pageshow", this.pageShowListener);
    }
    this.pageHideListener = null;
    this.pageShowListener = null;
    this.status = "off";
    this.reconnectAttempt = 0;
    this.parked = false;
    this.live.stopped();
  }

  private clearState(): void {
    this.version = null;
    this.ownVersion = null;
    this.undecided = [];
    this.answered = [];
    this.ownMove = null;
    this.lockedBy = null;
    this.lockedByYou = false;
    this.lockExpiresAt = null;
    this.lockKnown = false;
    this.seenHolding = {};
    this.role = null;
    this.threadsCursor = null;
    this.activityCursor = null;
    this.movedTo = null;
    this.viewers = [];
    this.deleted = false;
    this.unavailable = false;
  }

  private clearTimer(which: "idle" | "hidden" | "reconnect"): void {
    const timer =
      which === "idle"
        ? this.idleTimer
        : which === "hidden"
          ? this.hiddenTimer
          : this.reconnectTimer;
    if (timer !== null) clearTimeout(timer);
    if (which === "idle") this.idleTimer = null;
    else if (which === "hidden") this.hiddenTimer = null;
    else this.reconnectTimer = null;
  }

  /** `<server>/api/projects/<namespace>/<slug>/<action>`. */
  private url(serverUrl: string, projectId: string, action: string): string {
    const { namespace, project } = projectParams(projectId);
    return `${serverUrl.replace(/\/+$/, "")}/api/projects/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}/${action}`;
  }

  // ── The socket ──────────────────────────────────────────────────────────

  /** Opens the socket to the current server. */
  private open(): void {
    const serverUrl = this.target();
    if (serverUrl === null) return;
    this.parked = false;
    this.clearTimer("reconnect");
    // Also in a tab opened in the background, which never gets hidden.
    this.parkWhenHidden();
    this.status = this.reconnectAttempt === 0 ? "connecting" : "reconnecting";
    this.live.connecting(this.reconnectAttempt);
    let socket: LiveSocket;
    try {
      socket = this.connect(liveUrl(serverUrl));
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    this.socketServer = serverUrl;
    this.socketAccount = undefined;
    setTimeout(() => {
      if (this.socket !== socket || this.status === "open") return;
      this.closeSocket();
      this.scheduleReconnect();
    }, LIVE_CONNECT_TIMEOUT_MS);
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.status = "open";
      this.reconnectAttempt = 0;
      this.live.opened();
      const tab = this.identity()[TAB_HEADER];
      this.post({ type: "hello", tab });
      this.sendPresence();
      if (this.projectId !== null) this.subscribe(this.projectId);
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket || typeof event.data !== "string") return;
      let message: LiveMessage;
      try {
        message = JSON.parse(event.data) as LiveMessage;
      } catch {
        return;
      }
      this.live.noticed();
      this.receive(message);
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.socketServer = null;
      this.wake();
      if (this.parked || this.target() === null) {
        this.status = "off";
        this.live.stopped();
        return;
      }
      if ((event as { code?: unknown } | null)?.code === LIVE_SIGNED_OUT) {
        // What it showed was for the account that is gone.
        this.unread = null;
        this.viewers = [];
        this.open();
        return;
      }
      this.scheduleReconnect();
    };
  }

  /** Closes the socket without reconnecting. */
  private closeSocket(): void {
    const socket = this.socket;
    this.socket = null;
    this.socketServer = null;
    if (socket !== null) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    }
    this.wake();
  }

  /** Reconnects after a backoff with jitter (a restart drops every tab). */
  private scheduleReconnect(): void {
    this.reconnectAttempt += 1;
    this.status = "reconnecting";
    const ceiling = Math.min(
      LIVE_RECONNECT_MS * 2 ** (this.reconnectAttempt - 1),
      LIVE_RECONNECT_MAX_MS,
    );
    const delay = ceiling / 2 + Math.random() * (ceiling / 2);
    this.live.retrying(this.reconnectAttempt, delay);
    this.clearTimer("reconnect");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  /**
   * This tab signed in, signed out or got a guest account, and is `handle`
   * now: a socket opened as someone else is replaced.
   */
  accountChanged(handle: string | null): void {
    if (this.socketAccount !== undefined && this.socketAccount !== handle)
      this.reconnect();
  }

  /** Reconnects now: the next attempt starts at once. */
  reconnect(): void {
    if (this.target() === null) return;
    this.closeSocket();
    this.open();
  }

  /**
   * Closes a hidden tab's socket after a while, and reopens it on return.
   * A page that goes away closes it at once: the server renews this tab's
   * lease only while it is open, so a held lock lapses with the lease. The
   * browser may keep the page and show it again (the back button). What it
   * knew of the project is kept for that, so the state it then gets tells
   * whether anything changed.
   */
  private watchVisibility(): void {
    if (this.pageHideListener === null && typeof window !== "undefined") {
      this.pageHideListener = () => {
        this.park();
      };
      this.pageShowListener = () => {
        this.unpark();
      };
      window.addEventListener("pagehide", this.pageHideListener);
      window.addEventListener("pageshow", this.pageShowListener);
    }
    if (this.visibilityListener !== null || typeof document === "undefined")
      return;
    this.visibilityListener = () => {
      this.sendPresence();
      if (document.visibilityState === "hidden") {
        this.parkWhenHidden();
        return;
      }
      this.clearTimer("hidden");
      this.unpark();
    };
    document.addEventListener("visibilitychange", this.visibilityListener);
  }

  /** Parks a tab that stays hidden for `LIVE_HIDDEN_CLOSE_MS` from now. */
  private parkWhenHidden(): void {
    if (this.hiddenTimer !== null || !isHidden()) return;
    this.hiddenTimer = setTimeout(() => {
      this.hiddenTimer = null;
      this.park();
    }, LIVE_HIDDEN_CLOSE_MS);
  }

  /** Reopens the socket `park` closed, when something still needs it. */
  private unpark(): void {
    if (this.parked && this.target() !== null) this.open();
  }

  /** Closes the socket on purpose, until the tab needs it again. */
  private park(): void {
    this.parked = true;
    this.clearTimer("reconnect");
    this.closeSocket();
    this.status = "off";
    this.reconnectAttempt = 0;
    this.live.stopped();
  }

  /** Sends `message` when the socket is open; drops it otherwise. */
  private post(message: Record<string, unknown>): void {
    if (this.socket === null || this.status !== "open") return;
    try {
      this.socket.send(JSON.stringify(message));
    } catch {
      // The close handler reconnects.
    }
  }

  /**
   * Tells the other viewers of `project` what this tab shows of it
   * (`Modeling › drone.hcl`), for the list of who is viewing the project.
   */
  setView(project: string, label: string | null): void {
    if (this.view?.project === project && this.view.label === label) return;
    this.view = { project, label };
    this.sendPresence();
  }

  /** What this tab shows of `project`, or null when that is not known. */
  private viewOf(project: string | null): string | null {
    return this.view?.project === project ? this.view.label : null;
  }

  /**
   * Sends the tab's name and visibility to the server, and what it shows of
   * the open project. The project is named, since the page may already show
   * another than the one followed.
   */
  private sendPresence(): void {
    this.post({
      type: "presence",
      name: this.me,
      project: this.projectId,
      view: this.viewOf(this.projectId),
      hidden: isHidden(),
    });
  }

  private subscribe(projectId: string): void {
    this.post({
      type: "subscribe",
      project: projectId,
      view: this.viewOf(projectId),
    });
    this.live.following([projectId]);
  }

  /** Applies one message about the open project. */
  private receive(message: LiveMessage): void {
    if (message.type === "welcome") {
      this.socketSession = message.session === true;
      this.unread = typeof message.unread === "number" ? message.unread : null;
      if (typeof message.account === "string" || message.account === null) {
        this.socketAccount = message.account;
        this.onAccount?.(message.account);
      }
      return;
    }
    if (message.type === "inbox") {
      if (typeof message.unread === "number") this.unread = message.unread;
      return;
    }
    if (message.project !== this.projectId || this.projectId === null) return;
    switch (message.type) {
      case "state":
        this.applyState(message);
        this.wake();
        return;
      case "saved":
        if (typeof message.version === "string") {
          // All of them or none: a reload fetches just these.
          const listed: unknown[] | null = Array.isArray(message.paths)
            ? message.paths
            : null;
          const paths = listed?.every((p) => typeof p === "string")
            ? listed
            : undefined;
          this.moveHead({
            version: message.version,
            yours: message.yours === true,
            save: {
              version: message.version,
              ...(typeof message.previous === "string" &&
                paths !== undefined && { previous: message.previous, paths }),
            },
          });
        }
        return;
      case "lock":
        this.applyLock(message);
        return;
      case "cursors":
        this.applyCursors(message);
        return;
      case "presence":
        this.viewers = parseViewers(message.viewers);
        return;
      // This tab's own rename or deletion: the page goes on by itself.
      case "moved":
        if (typeof message.to === "string" && this.ownMove !== this.projectId)
          this.movedTo = message.to;
        return;
      case "deleted":
        if (this.ownMove !== this.projectId) this.deleted = true;
        return;
      case "unavailable":
        this.unavailable = true;
        this.role = null;
        this.applyLock({});
        this.wake();
        return;
    }
  }

  private applyState(state: LiveMessage): void {
    if (typeof state.version === "string")
      this.moveHead({ version: state.version, yours: false });
    this.applyLock(state);
    this.role = typeof state.role === "string" ? state.role : null;
    this.applyCursors(state);
    this.unavailable = false;
  }

  /** Applies a change of the project's head, or keeps it for `endSave`. */
  private moveHead(change: HeadChange): void {
    if (this.savingOpenProject()) this.undecided.push(change);
    else this.applyHead(change);
  }

  private applyHead({ version, yours, save }: HeadChange): void {
    if (this.projectId === null || version === this.version) return;
    const mine =
      yours || version === this.ownVersion || this.answered.includes(version);
    const first = this.version === null;
    if (mine) {
      this.ownVersion = version;
    } else if (!first) {
      this.ownVersion = null;
      // Before the pages hear of it: that is what reloads them.
      if (save !== undefined) this.onRemoteSave?.(this.projectId, save);
      this.remoteChanges += 1;
    }
    this.version = version;
  }

  /**
   * The project store calls this when it took in changes that others made to
   * `projectId` before a save of this tab went out, which no message may tell
   * of any more: the pages do not show them yet.
   */
  noteRemoteChange(projectId: string): void {
    if (projectId === this.projectId) this.remoteChanges += 1;
  }

  private applyCursors(cursors: LiveMessage): void {
    this.threadsCursor =
      typeof cursors.threads === "number" ? cursors.threads : null;
    this.activityCursor =
      typeof cursors.activity === "number" ? cursors.activity : null;
  }

  private applyLock(lock: LiveMessage): void {
    const before = this.heldElsewhereBy();
    if (before !== null) this.seenHolding[before] = Date.now();
    this.lockedBy = typeof lock.lockedBy === "string" ? lock.lockedBy : null;
    // A socket without a session cannot recognise this tab's lock, but a
    // save of ours in flight means we are the ones taking it.
    const ours =
      lock.lockedByYou === true ||
      (!this.socketSession && this.savingOpenProject());
    this.lockedByYou = this.lockedBy !== null && ours;
    this.lockExpiresAt =
      typeof lock.lockExpiresAt === "string" ? lock.lockExpiresAt : null;
    const known = this.lockKnown;
    this.lockKnown = true;
    const holder = this.heldElsewhereBy();
    if (holder === null || holder === before) return;
    const seen = this.seenHolding[holder];
    const quiet =
      seen !== undefined && Date.now() - seen < LOCK_NOTICE_QUIET_MS;
    if (known && !quiet) this.onLockedElsewhere?.(holder);
  }

  /** Who holds the open project, unless that is nobody or this tab. */
  private heldElsewhereBy(): string | null {
    return this.lockedByYou ? null : this.lockedBy;
  }

  /** Lets every `refresh()` waiting go on. */
  private wake(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const resolve of waiting) resolve();
  }

  /**
   * Asks the server for the project's state again and waits for it (at most
   * `LIVE_REFRESH_TIMEOUT_MS`). Never throws.
   */
  refresh(): Promise<void> {
    const { projectId } = this;
    // A socket still connecting asks for the state itself once it is open.
    const open = this.status === "open";
    if (projectId === null || !(open || this.status === "connecting"))
      return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(done, LIVE_REFRESH_TIMEOUT_MS);
      function done(): void {
        clearTimeout(timer);
        resolve();
      }
      this.waiting.push(done);
      if (open) this.subscribe(projectId);
    });
  }

  /**
   * Runs `recover` with the editors read-only (see `recovering`).
   */
  async whileRecovering(recover: () => Promise<unknown>): Promise<void> {
    this.recoveries += 1;
    try {
      await recover();
    } finally {
      this.recoveries -= 1;
    }
  }

  private savingOpenProject(): boolean {
    return this.projectId !== null && (this.saving[this.projectId] ?? 0) > 0;
  }

  /**
   * Called before this tab renames or deletes `projectId` itself, and with
   * null when that failed: the page then goes where it needs to on its own,
   * so the news of it is not news here.
   */
  noteOwnMove(projectId: string | null): void {
    this.ownMove = projectId;
  }

  /** The project store calls this as a save of `projectId` goes out. */
  beginSave(projectId: string): void {
    this.saving[projectId] = (this.saving[projectId] ?? 0) + 1;
  }

  /**
   * The project store calls this once a save of `projectId` is answered:
   * with the version it made, or null when it failed. The version is this
   * tab's own, so followers never reload it, and what else happened to the
   * project meanwhile was someone else's doing. A socket opened before the
   * tab had a session cannot tell this tab's lock from anyone else's, and
   * the save has just created one (also when it was refused): reconnecting
   * picks the cookie up.
   */
  endSave(projectId: string, version: string | null): void {
    this.saving[projectId] = Math.max((this.saving[projectId] ?? 0) - 1, 0);
    if (projectId !== this.projectId) return;
    if (version !== null) {
      this.ownVersion = version;
      this.answered.push(version);
    }
    if (!this.savingOpenProject()) {
      const { undecided } = this;
      this.undecided = [];
      for (const change of undecided) this.applyHead(change);
      this.answered = [];
    }
    if (!this.socketSession && this.status === "open") {
      this.socketSession = true;
      this.reconnect();
    }
  }

  // ── The lock ────────────────────────────────────────────────────────────

  /**
   * Frees the project when this tab holds it (the Unlock button), then
   * re-reads the state so the badge flips at once. Anyone else's live lock
   * is left alone by the server (409); the refresh then keeps showing their
   * hold. A closed tab needs none of this: its lease lapses on its own.
   */
  async unlock(): Promise<void> {
    const { projectId, serverUrl } = this;
    if (projectId === null || serverUrl === null) return;
    try {
      await this.fetchImpl(this.url(serverUrl, projectId, "release"), {
        method: "POST",
        headers: this.identity(),
      });
    } catch {
      // The lease lapses without it.
    }
    await this.refresh();
  }
}

/**
 * The shared lock state. Pages, the status bar, and the navbar all read
 * this module singleton; the project layout starts it per open project.
 */
export const projectLock = new ProjectLock();

/** The notification that someone took the lock, until the next one. */
let lockNotice: number | null = null;

/** Takes that notification down, when a newer one says more. */
function dismissLockNotice(): void {
  if (lockNotice !== null) toastState.dismiss(lockNotice);
  lockNotice = null;
}

projectLock.onLockedElsewhere = (holder) => {
  dismissLockNotice();
  lockNotice = toastState.show(`Project locked by ${escapeMarkdown(holder)}`);
};

/** Refused writes being handled (see `handleLockLost`). */
let lost = 0;

/**
 * Handles a refused write: re-reads the lock state, reloads the caller, and
 * tells the user what happened. The caller passes its own reload (and, for
 * draft-holding editors, draft cleanup first): the shared cache was already
 * dropped by the store, so `reload` starts from the truth. Every editor is
 * read-only until then (`projectLock.recovering`).
 *
 * A refusal because the lock was lost also flips the project read-only
 * through the refreshed state — the editor stays that way until the holder
 * lets go. A refusal because the project moved on leaves the lock free or
 * with this tab, and is told apart by that.
 */
export async function handleLockLost(
  reload: () => Promise<unknown>,
): Promise<void> {
  lost += 1;
  try {
    await projectLock.whileRecovering(async () => {
      await projectLock.refresh();
      await reload();
    });
  } finally {
    lost -= 1;
  }
  // One message for writes refused together.
  if (lost > 0) return;
  const holder = projectLock.lockedByYou ? null : projectLock.lockedBy;
  if (holder !== null) dismissLockNotice();
  toastState.show(
    holder !== null
      ? `This project is locked by ${escapeMarkdown(holder)} — your change was not saved`
      : "The project changed elsewhere, so it was reloaded — your last change was not saved",
    "warning",
    8000,
  );
}
