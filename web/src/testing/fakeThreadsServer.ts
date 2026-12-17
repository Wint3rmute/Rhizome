// A fake database-mode server for a project's threads and the signed-in
// account's inbox (threads/threads.ts), kept in memory like the server keeps
// them. For stories and tests. It follows the server where the client
// depends on it: answers carry the whole thread, a deleted comment keeps its
// place with no body, and the inbox pages newest first.
import type {
  Anchor,
  InboxNotification,
  Thread,
  ThreadActor,
  ThreadComment,
} from "../threads/threads";
import type { FetchLike } from "../vfs/vfsStore";

/** Ada, who the fake server takes every request from. */
export const ADA: ThreadActor = { handle: "ada", displayName: "Ada Lovelace" };
/** Grace, who wrote what Ada did not. */
export const GRACE: ThreadActor = {
  handle: "grace",
  displayName: "Grace Hopper",
};

/** A comment by Ada, unless `overrides` say otherwise. */
export function fakeComment(
  id: number,
  body: string,
  overrides: Partial<ThreadComment> = {},
): ThreadComment {
  const minute = String(id % 60).padStart(2, "0");
  return {
    id,
    author: ADA,
    body,
    createdAt: `2026-12-13T10:${minute}:00.000Z`,
    editedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

/** An open thread on `view`, pinned to a point, with `comments`. */
export function fakeThread(
  id: number,
  view: string,
  comments: ThreadComment[],
  overrides: Partial<Thread> = {},
): Thread {
  return {
    id,
    view,
    anchor: { kind: "point", x: 40, y: 40 },
    outdated: false,
    revision: 3,
    author: comments[0]?.author ?? ADA,
    createdAt: comments[0]?.createdAt ?? "2026-12-13T10:00:00.000Z",
    resolvedAt: null,
    resolvedBy: null,
    comments,
    ...overrides,
  };
}

/** A notification for Ada about something Grace did on the drone project. */
export function fakeNotification(
  id: number,
  reason: InboxNotification["reason"],
  overrides: Partial<InboxNotification> = {},
): InboxNotification {
  const minute = String(id % 60).padStart(2, "0");
  return {
    id,
    reason,
    read: false,
    event: {
      id: id + 100,
      at: `2026-12-13T11:${minute}:00.000Z`,
      kind: reason === "member" ? "member.granted" : "comment.created",
      actor: GRACE,
      project: "ada/drone",
      payload:
        reason === "member"
          ? { to: "editor" }
          : { thread: 1, view: "main", excerpt: "Have a look" },
    },
    ...overrides,
  };
}

/** The URL a `fetch` was asked for. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

/** A JSON answer. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export interface FakeThreadsServerOptions {
  threads?: Thread[];
  /** Ada's inbox, newest first. */
  notifications?: InboxNotification[];
  /** Fail every request with this status. */
  failWith?: number;
}

/** A fake server and what it was asked. */
export interface FakeThreadsServer {
  fetch: FetchLike;
  /** `METHOD path?query` of every request, in order. */
  requests: string[];
  threads: Thread[];
  notifications: InboxNotification[];
}

const NOW = "2026-12-13T12:00:00.000Z";

/** A fake threads server for one project (any address), signed in as Ada. */
export function fakeThreadsServer(
  opts: FakeThreadsServerOptions = {},
): FakeThreadsServer {
  const server: FakeThreadsServer = {
    fetch: () => Promise.reject(new Error("unset")),
    requests: [],
    threads: structuredClone(opts.threads ?? []),
    notifications: structuredClone(opts.notifications ?? []),
  };
  let nextId = 1000;

  const unread = () => server.notifications.filter((n) => !n.read).length;
  const replace = (thread: Thread) => {
    server.threads = server.threads.map((t) =>
      t.id === thread.id ? thread : t,
    );
    return json(thread);
  };
  const owning = (comment: number) =>
    server.threads.find((t) => t.comments.some((c) => c.id === comment));

  const inbox = (url: URL) => {
    const before = Number(url.searchParams.get("before") ?? Infinity);
    const limit = Number(url.searchParams.get("limit") ?? 30);
    const page = server.notifications
      .filter((n) => n.id < before)
      .slice(0, limit);
    const last = page.at(-1)?.id;
    const more =
      last !== undefined && server.notifications.some((n) => n.id < last);
    return json({
      notifications: page,
      unread: unread(),
      next: more ? last : null,
    });
  };

  const handle = (method: string, url: URL, body: Record<string, unknown>) => {
    if (url.pathname === "/api/me/notifications") {
      if (method === "GET") return inbox(url);
      const ids = Array.isArray(body.ids) ? (body.ids as number[]) : null;
      for (const n of server.notifications) {
        if (ids === null || ids.includes(n.id)) n.read = true;
      }
      return json({ unread: unread() });
    }
    const [resource, id, sub] = url.pathname.split("/").slice(5);
    const text = typeof body.body === "string" ? body.body : "";
    if (resource === "threads" && id === undefined && method === "GET") {
      return json({ threads: server.threads });
    }
    if (resource === "threads" && id === undefined && method === "POST") {
      nextId += 1;
      const thread = fakeThread(
        nextId,
        String(body.view),
        [fakeComment(nextId, text, { createdAt: NOW })],
        { anchor: body.anchor as Anchor, createdAt: NOW },
      );
      server.threads.push(thread);
      return json(thread, 201);
    }
    const thread = server.threads.find((t) => t.id === Number(id));
    if (resource === "threads" && thread && sub === "comments") {
      nextId += 1;
      const comment = fakeComment(nextId, text, { createdAt: NOW });
      replace({ ...thread, comments: [...thread.comments, comment] });
      return json(
        server.threads.find((t) => t.id === thread.id),
        201,
      );
    }
    if (resource === "threads" && thread && method === "PATCH") {
      if (body.anchor)
        return replace({
          ...thread,
          anchor: body.anchor as Anchor,
          outdated: false,
        });
      const resolved = body.resolved === true;
      return replace({
        ...thread,
        resolvedAt: resolved ? NOW : null,
        resolvedBy: resolved ? ADA : null,
      });
    }
    const owner = resource === "comments" ? owning(Number(id)) : undefined;
    if (owner) {
      const comments = owner.comments.map((c) =>
        c.id !== Number(id)
          ? c
          : method === "DELETE"
            ? { ...c, body: null, deletedAt: NOW }
            : { ...c, body: text, editedAt: NOW },
      );
      return replace({ ...owner, comments });
    }
    return json({ message: "not found" }, 404);
  };

  server.fetch = (input, init) => {
    const url = new URL(urlOf(input), "http://fake");
    const method = init?.method ?? "GET";
    server.requests.push(`${method} ${url.pathname}${url.search}`);
    if (opts.failWith !== undefined) {
      return Promise.resolve(json({ message: "broken" }, opts.failWith));
    }
    const body = JSON.parse(
      typeof init?.body === "string" ? init.body : "{}",
    ) as Record<string, unknown>;
    return Promise.resolve(handle(method, url, body));
  };
  return server;
}
