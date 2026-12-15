// A fake database-mode server for the activity feed and the audit trail
// (account/activity.ts): `GET /api/projects/{p}/activity` answers `activity`
// a page at a time, `GET /api/admin/events` the `trail` (for admins only,
// filtered by `kind` like the server). For stories and tests.
import type {
  ActivityEntry,
  AuditEvent,
  EditSession,
} from "../account/activity";
import type { FetchLike } from "../vfs/vfsStore";

export interface FakeActivityServerOptions {
  /** The feed's entries, newest first. */
  activity?: ActivityEntry[];
  /** The trail's events, newest first. */
  trail?: AuditEvent[];
  /** Whether the caller is an admin (the trail answers 403 otherwise). */
  admin?: boolean;
  /** Entries or events per page. */
  pageSize?: number;
}

/** One recorded event, by Ada on the web unless `overrides` say otherwise. */
export function fakeEvent(
  id: number,
  kind: string,
  overrides: Partial<AuditEvent> = {},
): AuditEvent {
  return {
    id,
    at: `2026-12-13T${String(9 + Math.floor(id / 60)).padStart(2, "0")}:${String(id % 60).padStart(2, "0")}:00.000Z`,
    kind,
    actor: { handle: "ada", displayName: "Ada Lovelace" },
    via: "web",
    agent: false,
    client: null,
    token: null,
    project: "ada/drone",
    group: null,
    revision: null,
    payload: {},
    ...overrides,
  };
}

/** A feed entry for one event (see `fakeEvent`). */
export function fakeEntry(
  id: number,
  kind: string,
  overrides: Partial<AuditEvent> = {},
): ActivityEntry {
  return { type: "event", ...fakeEvent(id, kind, overrides) };
}

/** An editing session of Ada's, as the feed groups saves. */
export function fakeSession(
  overrides: Partial<EditSession> = {},
): ActivityEntry {
  return {
    type: "edits",
    actor: { handle: "ada", displayName: "Ada Lovelace" },
    via: "web",
    agent: false,
    client: null,
    from: "2026-12-13T10:02:00.000Z",
    to: "2026-12-13T10:19:00.000Z",
    firstRevision: 4,
    lastRevision: 17,
    saves: 14,
    created: false,
    labels: [],
    changes: { added: 0, removed: 0, changed: 0, renamed: 0 },
    highlights: [],
    firstEvent: 1,
    lastEvent: 14,
    ...overrides,
  };
}

/** The URL a `fetch` was asked for. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** JSON `body` with `status`. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** The page of `items` older than `before`, `size` at a time. */
function page<T>(
  items: T[],
  idOf: (item: T) => number,
  before: string | null,
  size: number,
): { items: T[]; next: number | null } {
  const start =
    before === null
      ? 0
      : items.findIndex((item) => idOf(item) < Number(before));
  const from = start === -1 ? items.length : start;
  const slice = items.slice(from, from + size);
  const more = from + size < items.length;
  const last = slice.at(-1);
  return {
    items: slice,
    next: more && last !== undefined ? idOf(last) : null,
  };
}

/** The id an entry is paged by: its oldest event. */
function entryId(entry: ActivityEntry): number {
  return entry.type === "edits" ? entry.firstEvent : entry.id;
}

export function makeFakeActivityServer(
  options: FakeActivityServerOptions = {},
) {
  const { activity = [], trail = [], admin = true, pageSize = 50 } = options;
  const requests: string[] = [];
  const fetchImpl: FetchLike = (input) => {
    const url = new URL(urlOf(input), "http://rhizome.test");
    requests.push(`${url.pathname}${url.search}`);
    const before = url.searchParams.get("before");
    if (url.pathname.endsWith("/activity")) {
      const { items, next } = page(activity, entryId, before, pageSize);
      return Promise.resolve(json({ entries: items, next }));
    }
    if (url.pathname === "/api/admin/events") {
      if (!admin) {
        return Promise.resolve(
          json({ message: "only admins can do this" }, 403),
        );
      }
      const kind = url.searchParams.get("kind") ?? "";
      const kept = trail.filter((event) => event.kind.startsWith(kind));
      const { items, next } = page(kept, (event) => event.id, before, pageSize);
      return Promise.resolve(json({ events: items, next }));
    }
    return Promise.resolve(json({ message: "not found" }, 404));
  };
  return { fetch: fetchImpl, requests };
}
