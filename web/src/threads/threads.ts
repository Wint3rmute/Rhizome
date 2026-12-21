// Threads on views and the inbox (proposal 0007, task 0007.7). Database
// mode only.
//
//   GET    /api/projects/{p}/threads                    every thread, oldest first
//   POST   /api/projects/{p}/threads                    start one on a view
//   POST   /api/projects/{p}/threads/{id}/comments      reply
//   PATCH  /api/projects/{p}/threads/{id}               move, resolve or reopen
//   PATCH  /api/projects/{p}/comments/{id}              edit your comment
//   DELETE /api/projects/{p}/comments/{id}              delete a comment
//   GET    /api/me/notifications?before=&limit=         the inbox, newest first
//   PATCH  /api/me/notifications                        mark read
//
// A thread belongs to one view (by label) and is anchored to a point, a
// node (key plus the clicked spot as fractions of the node's size) or a
// connection (system plus label). The server keeps anchors following
// renames and marks a thread outdated, at its last position, when what it
// pins is gone.
//
// DOM free, like ../history: everything goes through an injectable
// `fetch`, so stories and tests run it against a fake server.
import { z } from "zod";
import { identityHeaders } from "../collab/identity";
import { projectParams } from "../vfs/projectId";
import type { FetchLike } from "../vfs/vfsStore";
import { AccountRequestError, reasonOf } from "../account/account";

const ActorSchema = z.object({
  handle: z.string(),
  displayName: z.string(),
});

/** Someone as threads show them. */
export type ThreadActor = z.infer<typeof ActorSchema>;

const AnchorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("point"), x: z.number(), y: z.number() }),
  z.object({
    kind: z.literal("node"),
    node: z.string(),
    fx: z.number(),
    fy: z.number(),
    x: z.number(),
    y: z.number(),
  }),
  z.object({
    kind: z.literal("connection"),
    system: z.string(),
    connection: z.string(),
    x: z.number(),
    y: z.number(),
  }),
]);

/** Where a thread's pin sits on its view. */
export type Anchor = z.infer<typeof AnchorSchema>;

const CommentSchema = z.object({
  id: z.number(),
  author: ActorSchema.nullable(),
  body: z.string().nullable(),
  createdAt: z.string(),
  editedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
});

/** One comment; `body` is null once deleted. */
export type ThreadComment = z.infer<typeof CommentSchema>;

const ThreadSchema = z.object({
  id: z.number(),
  view: z.string(),
  anchor: AnchorSchema,
  outdated: z.boolean(),
  revision: z.number(),
  author: ActorSchema.nullable(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
  resolvedBy: ActorSchema.nullable(),
  comments: z.array(CommentSchema),
});

/** A thread on a view, its opening comment first. */
export type Thread = z.infer<typeof ThreadSchema>;

const ThreadsSchema = z.object({ threads: z.array(ThreadSchema) });

const NotificationSchema = z.object({
  id: z.number(),
  reason: z.enum(["mention", "reply", "member"]),
  read: z.boolean(),
  event: z.object({
    id: z.number(),
    at: z.string(),
    kind: z.string(),
    actor: ActorSchema.nullable(),
    project: z.string().nullable(),
    payload: z.record(z.string(), z.unknown()),
  }),
});

/** One entry of the inbox. */
export type InboxNotification = z.infer<typeof NotificationSchema>;

const InboxSchema = z.object({
  notifications: z.array(NotificationSchema),
  unread: z.number(),
  next: z.number().nullable(),
});

/** A page of the inbox, newest first, and how many are unread in all. */
export type Inbox = z.infer<typeof InboxSchema>;

const UnreadSchema = z.object({ unread: z.number() });

/** A thread to start. */
export interface NewThread {
  view: string;
  anchor: Anchor;
  body: string;
}

export interface ThreadsClientOptions {
  fetch?: FetchLike | undefined;
  /** Headers each request carries (tab id, CSRF token). */
  headers?: (() => Record<string, string>) | undefined;
}

/** The thread and inbox routes. */
export class ThreadsClient {
  private readonly fetchImpl: FetchLike;
  private readonly headers: () => Record<string, string>;

  constructor(opts: ThreadsClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.headers = opts.headers ?? identityHeaders;
  }

  /** `/api/projects/<namespace>/<slug>`. */
  private projectPath(projectId: string): string {
    const { namespace, project } = projectParams(projectId);
    return `/api/projects/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}`;
  }

  /** The JSON answer to `method url`, checked against `schema`. */
  private async send<T>(
    method: string,
    url: string,
    schema: z.ZodType<T>,
    body?: unknown,
  ): Promise<T> {
    const response = await this.fetchImpl(url, {
      method,
      headers:
        body === undefined
          ? this.headers()
          : { "content-type": "application/json", ...this.headers() },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      throw new AccountRequestError(await reasonOf(response), response.status);
    }
    return schema.parse(await response.json());
  }

  /** Every thread of `projectId`, oldest first. */
  async threads(projectId: string): Promise<Thread[]> {
    const url = `${this.projectPath(projectId)}/threads`;
    return (await this.send("GET", url, ThreadsSchema)).threads;
  }

  /** Starts a thread. */
  create(projectId: string, thread: NewThread): Promise<Thread> {
    const url = `${this.projectPath(projectId)}/threads`;
    return this.send("POST", url, ThreadSchema, thread);
  }

  /** Replies in thread `id`; answers the thread. */
  reply(projectId: string, id: number, body: string): Promise<Thread> {
    const url = `${this.projectPath(projectId)}/threads/${String(id)}/comments`;
    return this.send("POST", url, ThreadSchema, { body });
  }

  /** Re-anchor a thread on its current diagram. */
  move(projectId: string, id: number, anchor: Anchor): Promise<Thread> {
    const url = `${this.projectPath(projectId)}/threads/${String(id)}`;
    return this.send("PATCH", url, ThreadSchema, { anchor });
  }

  /** Resolves or reopens thread `id`. */
  resolve(projectId: string, id: number, resolved: boolean): Promise<Thread> {
    const url = `${this.projectPath(projectId)}/threads/${String(id)}`;
    return this.send("PATCH", url, ThreadSchema, { resolved });
  }

  /** Changes your comment `id`'s text; answers its thread. */
  edit(projectId: string, id: number, body: string): Promise<Thread> {
    const url = `${this.projectPath(projectId)}/comments/${String(id)}`;
    return this.send("PATCH", url, ThreadSchema, { body });
  }

  /** Deletes comment `id`; answers its thread. */
  remove(projectId: string, id: number): Promise<Thread> {
    const url = `${this.projectPath(projectId)}/comments/${String(id)}`;
    return this.send("DELETE", url, ThreadSchema);
  }

  /** A page of the signed-in account's inbox. */
  inbox(
    query: { before?: number | null; limit?: number } = {},
  ): Promise<Inbox> {
    const params = new URLSearchParams();
    if (query.before !== undefined && query.before !== null) {
      params.set("before", String(query.before));
    }
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    const search = params.size === 0 ? "" : `?${params.toString()}`;
    return this.send("GET", `/api/me/notifications${search}`, InboxSchema);
  }

  /** Marks `ids` read, or every notification; answers how many stay unread. */
  async markRead(ids?: number[]): Promise<number> {
    const body = ids === undefined ? {} : { ids };
    return (
      await this.send("PATCH", "/api/me/notifications", UnreadSchema, body)
    ).unread;
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────

/** The threads on `view`, open ones first, each group oldest first. */
export function threadsOnView(
  threads: readonly Thread[],
  view: string,
): Thread[] {
  const on = threads.filter((thread) => thread.view === view);
  return [
    ...on.filter((thread) => thread.resolvedAt === null),
    ...on.filter((thread) => thread.resolvedAt !== null),
  ];
}

/** Threads grouped by view label, views in name order. */
export function threadsByView(
  threads: readonly Thread[],
): { view: string; threads: Thread[] }[] {
  const views = [...new Set(threads.map((thread) => thread.view))].sort();
  return views.map((view) => ({ view, threads: threadsOnView(threads, view) }));
}

/** The comments that still have a body. */
export function liveComments(thread: Thread): ThreadComment[] {
  return thread.comments.filter((comment) => comment.body !== null);
}

/** What a pin or a list row says about a thread: its opening line. */
export function threadTitle(thread: Thread): string {
  const first = thread.comments[0]?.body ?? null;
  if (first === null) return "Deleted comment";
  const line = first.split("\n").find((l) => l.trim() !== "") ?? "";
  const plain = line.replace(/[*_`#>[\]]/g, "").trim();
  return plain.length > 80 ? `${plain.slice(0, 79)}…` : plain;
}

/**
 * A node's key as anchors store it: view files may prefix it with `/`, the
 * server's own `node_key` strips it the same way.
 */
export function nodeKey(key: string): string {
  return key.replace(/^\/+/, "");
}

/**
 * The view label a view file's path (under `views/` or not) stands for: its
 * name without folders and `.hcl`, as the server keys threads and links.
 */
export function viewLabelOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.endsWith(".hcl") ? name.slice(0, -".hcl".length) : name;
}

/**
 * Applies `resolved` to a thread with `apply`; answers why it failed, or
 * null when it worked. Shared by every place that resolves or reopens.
 */
export async function attemptResolve(
  resolved: boolean,
  apply: (resolved: boolean) => Promise<unknown>,
): Promise<string | null> {
  try {
    await apply(resolved);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Could not update thread.";
  }
}

/** A box as the diagram scene draws it. */
export interface PinBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where a thread's pin sits on the drawn view: on its node's spot, on its
 * connection's label point, or where the server last saw it (a point
 * anchor, or anything outdated or not drawn right now).
 */
export function pinPoint(
  thread: Thread,
  nodes: ReadonlyMap<string, PinBox>,
  connections: ReadonlyMap<string, { x: number; y: number }>,
): { x: number; y: number } {
  const anchor = thread.anchor;
  if (!thread.outdated && anchor.kind === "node") {
    const box = nodes.get(nodeKey(anchor.node));
    if (box) {
      return {
        x: box.x + anchor.fx * box.width,
        y: box.y + anchor.fy * box.height,
      };
    }
  }
  if (!thread.outdated && anchor.kind === "connection") {
    const point = connections.get(anchor.connection);
    if (point) return point;
  }
  return { x: anchor.x, y: anchor.y };
}

/**
 * The anchor a click at world point `at` makes: on the node `node` (the
 * innermost one hit, with its box) as a fraction of its size, on the
 * connection `connection`, or at the point itself.
 */
export function anchorAt(
  at: { x: number; y: number },
  hit:
    | { kind: "node"; key: string; box: PinBox }
    | { kind: "connection"; system: string; connection: string }
    | null,
): Anchor {
  const round = (value: number) => Math.round(value * 1000) / 1000;
  if (hit?.kind === "node") {
    const { box } = hit;
    const fraction = (value: number, size: number) =>
      size > 0 ? round(Math.min(1, Math.max(0, value / size))) : 0.5;
    return {
      kind: "node",
      node: nodeKey(hit.key),
      fx: fraction(at.x - box.x, box.width),
      fy: fraction(at.y - box.y, box.height),
      x: round(at.x),
      y: round(at.y),
    };
  }
  if (hit?.kind === "connection") {
    return {
      kind: "connection",
      system: hit.system,
      connection: hit.connection,
      x: round(at.x),
      y: round(at.y),
    };
  }
  return { kind: "point", x: round(at.x), y: round(at.y) };
}

/**
 * The @mention being typed at `caret` in `text`: the handle so far and where
 * its `@` sits, or null when the caret is not in one.
 */
export function mentionAt(
  text: string,
  caret: number,
): { query: string; start: number } | null {
  const before = text.slice(0, caret);
  const match = /(^|[^\p{L}\p{N}_-])@([a-z0-9_-]*)$/u.exec(before);
  if (!match) return null;
  const query = match[2] ?? "";
  return { query, start: caret - query.length - 1 };
}

/** `text` with the mention at `start` (up to `caret`) replaced by `@handle `. */
export function completeMention(
  text: string,
  start: number,
  caret: number,
  handle: string,
): { text: string; caret: number } {
  const inserted = `@${handle} `;
  return {
    text: text.slice(0, start) + inserted + text.slice(caret),
    caret: start + inserted.length,
  };
}

/** The inbox wording of a notification: who did what, where. */
export function notificationText(notification: InboxNotification): string {
  const { event, reason } = notification;
  const who = event.actor?.displayName ?? "Someone";
  const view =
    typeof event.payload.view === "string" ? event.payload.view : null;
  const where = view === null ? "" : ` on ${view}`;
  switch (reason) {
    case "mention":
      return `${who} mentioned you${where}`;
    case "reply":
      return `${who} replied${where}`;
    case "member": {
      const role = typeof event.payload.to === "string" ? event.payload.to : "";
      return `${who} made you ${role === "" ? "a member" : articled(role)}`;
    }
  }
}

/** `role` with its article: "an owner", "a viewer". */
function articled(role: string): string {
  return /^[aeiou]/.test(role) ? `an ${role}` : `a ${role}`;
}

/**
 * Where a notification leads, within a project: the thread in Modeling
 * (`modeling?thread=<id>`, which opens its view) or the project's overview.
 * Null for a notification about no project.
 */
export function notificationTarget(notification: InboxNotification): {
  namespace: string;
  project: string;
  page: "modeling" | "overview";
  thread: number | null;
} | null {
  const { event } = notification;
  if (event.project === null) return null;
  const slash = event.project.indexOf("/");
  if (slash === -1) return null;
  const namespace = event.project.slice(0, slash);
  const project = event.project.slice(slash + 1);
  const thread = event.payload.thread;
  return typeof thread === "number"
    ? { namespace, project, page: "modeling", thread }
    : { namespace, project, page: "overview", thread: null };
}
