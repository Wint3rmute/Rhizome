// The live connection's state, for the bottom bar's network indicator.
//
// A pure module (no Svelte runes), like ./netActivity.ts: the project lock
// (`collab/projectLock.svelte.ts`) reports what its socket does, and the
// indicator renders snapshots. Unit tests drive it with fake timers.
//
// States:
//   off          – no socket: browser-only mode, nothing followed, or a
//                  hidden tab that closed it on purpose;
//   connecting   – the first attempt is under way;
//   open         – connected: notices arrive as they happen;
//   reconnecting – the socket dropped or could not open, and the next
//                  attempt is scheduled (`nextRetryAt`).

export type LiveState = "off" | "connecting" | "open" | "reconnecting";

/** What the indicator shows, as plain data. */
export interface LiveStatusSnapshot {
  state: LiveState;
  /** When the current state began (ms since the epoch), or null if never. */
  since: number | null;
  /** The projects the socket follows. */
  projects: string[];
  /** When the last notice arrived, or null when none has yet. */
  lastNoticeAt: number | null;
  /** Failed attempts in a row (0 while connected). */
  attempt: number;
  /** When the next attempt starts, while reconnecting. */
  nextRetryAt: number | null;
}

export class LiveStatusTracker {
  private state: LiveState = "off";
  private since: number | null = null;
  private projects: string[] = [];
  private lastNoticeAt: number | null = null;
  private attempt = 0;
  private nextRetryAt: number | null = null;
  private listeners = new Set<() => void>();

  constructor(private readonly now: () => number = Date.now) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  snapshot(): LiveStatusSnapshot {
    return {
      state: this.state,
      since: this.since,
      projects: [...this.projects],
      lastNoticeAt: this.lastNoticeAt,
      attempt: this.attempt,
      nextRetryAt: this.nextRetryAt,
    };
  }

  /** An attempt to open the socket started (`attempt` failed before it). */
  connecting(attempt: number): void {
    this.attempt = attempt;
    this.nextRetryAt = null;
    this.enter(attempt === 0 ? "connecting" : "reconnecting");
  }

  /** The socket is open. */
  opened(): void {
    this.attempt = 0;
    this.nextRetryAt = null;
    this.enter("open");
  }

  /** The socket is down; attempt `attempt` starts in `delayMs`. */
  retrying(attempt: number, delayMs: number): void {
    this.attempt = attempt;
    this.nextRetryAt = this.now() + delayMs;
    this.enter("reconnecting");
  }

  /** The socket was closed on purpose. */
  stopped(): void {
    this.attempt = 0;
    this.nextRetryAt = null;
    this.projects = [];
    this.enter("off");
  }

  /** The socket now follows `projects`. */
  following(projects: string[]): void {
    this.projects = [...projects];
    this.emit();
  }

  /** A notice arrived. */
  noticed(): void {
    this.lastNoticeAt = this.now();
    this.emit();
  }

  private enter(state: LiveState): void {
    // Since when the connection is in this state: a retry while already
    // reconnecting keeps the time it went down.
    if (state !== this.state || this.since === null) this.since = this.now();
    this.state = state;
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

/** The app-wide connection state the bottom bar shows. */
export const liveStatus = new LiveStatusTracker();

/** The bar's label for a connection state. */
export function liveLabel(snapshot: LiveStatusSnapshot): string {
  switch (snapshot.state) {
    case "open":
      return "Live";
    case "connecting":
      return "Connecting…";
    case "reconnecting":
      return "Reconnecting…";
    case "off":
      return "Disconnected";
  }
}

/** `at` relative to `now`, in words: "just now", "12 s ago", "in 4 s". */
export function relativeTime(at: number, now: number): string {
  const seconds = Math.round((at - now) / 1000);
  const size = Math.abs(seconds);
  if (size < 1) return "just now";
  const amount =
    size < 60
      ? `${String(size)} s`
      : size < 3600
        ? `${String(Math.floor(size / 60))} min`
        : `${String(Math.floor(size / 3600))} h`;
  return seconds > 0 ? `in ${amount}` : `${amount} ago`;
}
