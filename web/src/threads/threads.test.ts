import { describe, expect, it } from "vitest";
import {
  anchorAt,
  attemptResolve,
  completeMention,
  mentionAt,
  nodeKey,
  notificationTarget,
  notificationText,
  pinPoint,
  threadsByView,
  threadsOnView,
  threadTitle,
  ThreadsClient,
  viewLabelOf,
} from "./threads";
import { ProjectThreads } from "./projectThreads.svelte";
import {
  fakeComment,
  fakeNotification,
  fakeThread,
  fakeThreadsServer,
} from "../testing/fakeThreadsServer";

const resolvedAt = "2026-12-13T11:00:00.000Z";

describe("thread lists", () => {
  const threads = [
    fakeThread(1, "power", [fakeComment(1, "a")], { resolvedAt }),
    fakeThread(2, "main", [fakeComment(2, "b")]),
    fakeThread(3, "power", [fakeComment(3, "c")]),
  ];

  it("put a view's open threads first", () => {
    expect(threadsOnView(threads, "power").map((t) => t.id)).toEqual([3, 1]);
  });

  it("group threads by view in name order", () => {
    expect(
      threadsByView(threads).map((g) => [g.view, g.threads.map((t) => t.id)]),
    ).toEqual([
      ["main", [2]],
      ["power", [3, 1]],
    ]);
  });

  it("title a thread by the opening comment's first line, plain", () => {
    const thread = fakeThread(1, "main", [
      fakeComment(1, "\n**Check** the `battery`\nsecond line"),
    ]);
    expect(threadTitle(thread)).toBe("Check the battery");
    const long = fakeThread(2, "main", [fakeComment(2, "x".repeat(100))]);
    expect(threadTitle(long)).toHaveLength(80);
    const gone = fakeThread(3, "main", [fakeComment(3, "", { body: null })]);
    expect(threadTitle(gone)).toBe("Deleted comment");
  });
});

describe("pins", () => {
  const nodes = new Map([
    ["drone/battery", { x: 100, y: 50, width: 200, height: 100 }],
  ]);
  const connections = new Map([["power", { x: 7, y: 9 }]]);

  it("sit on their node's spot, following it", () => {
    const thread = fakeThread(1, "main", [], {
      anchor: {
        kind: "node",
        node: "/drone/battery",
        fx: 0.25,
        fy: 0.5,
        x: 0,
        y: 0,
      },
    });
    expect(pinPoint(thread, nodes, connections)).toEqual({ x: 150, y: 100 });
  });

  it("sit on their connection's label", () => {
    const thread = fakeThread(1, "main", [], {
      anchor: {
        kind: "connection",
        system: "drone",
        connection: "power",
        x: 0,
        y: 0,
      },
    });
    expect(pinPoint(thread, nodes, connections)).toEqual({ x: 7, y: 9 });
  });

  it("stay where the server last saw them when outdated or not drawn", () => {
    const outdated = fakeThread(1, "main", [], {
      outdated: true,
      anchor: { kind: "node", node: "drone/battery", fx: 0, fy: 0, x: 3, y: 4 },
    });
    expect(pinPoint(outdated, nodes, connections)).toEqual({ x: 3, y: 4 });
    const missing = fakeThread(2, "main", [], {
      anchor: { kind: "node", node: "drone/gone", fx: 0, fy: 0, x: 5, y: 6 },
    });
    expect(pinPoint(missing, nodes, connections)).toEqual({ x: 5, y: 6 });
  });

  it("are placed on a node as fractions of its size", () => {
    const box = { x: 100, y: 50, width: 200, height: 100 };
    expect(
      anchorAt(
        { x: 150.12345, y: 200 },
        { kind: "node", key: "/drone/battery", box },
      ),
    ).toEqual({
      kind: "node",
      node: "drone/battery",
      fx: 0.251,
      fy: 1,
      x: 150.123,
      y: 200,
    });
    expect(
      anchorAt(
        { x: 1, y: 2 },
        { kind: "connection", system: "drone", connection: "power" },
      ),
    ).toEqual({
      kind: "connection",
      system: "drone",
      connection: "power",
      x: 1,
      y: 2,
    });
    expect(anchorAt({ x: 1, y: 2 }, null)).toEqual({
      kind: "point",
      x: 1,
      y: 2,
    });
  });
});

describe("mentions", () => {
  it("are found at the caret", () => {
    expect(mentionAt("hi @gr", 6)).toEqual({ query: "gr", start: 3 });
    expect(mentionAt("@", 1)).toEqual({ query: "", start: 0 });
    expect(mentionAt("mail ada@example", 16)).toBeNull();
    expect(mentionAt("hi @gr there", 12)).toBeNull();
  });

  it("are completed with the chosen handle", () => {
    expect(completeMention("hi @gr!", 3, 6, "grace")).toEqual({
      text: "hi @grace !",
      caret: 10,
    });
  });
});

describe("notifications", () => {
  it("say who did what where", () => {
    expect(notificationText(fakeNotification(1, "mention"))).toBe(
      "Grace Hopper mentioned you on main",
    );
    expect(notificationText(fakeNotification(2, "reply"))).toBe(
      "Grace Hopper replied on main",
    );
    expect(notificationText(fakeNotification(3, "member"))).toBe(
      "Grace Hopper made you an editor",
    );
  });

  it("lead to the thread, or to the project", () => {
    expect(notificationTarget(fakeNotification(1, "mention"))).toEqual({
      namespace: "ada",
      project: "drone",
      page: "modeling",
      thread: 1,
    });
    expect(notificationTarget(fakeNotification(2, "member"))).toEqual({
      namespace: "ada",
      project: "drone",
      page: "overview",
      thread: null,
    });
  });
});

function client(server = fakeThreadsServer()) {
  return new ThreadsClient({ fetch: server.fetch, headers: () => ({}) });
}

describe("ThreadsClient", () => {
  it("starts, replies to, resolves, edits and deletes", async () => {
    const server = fakeThreadsServer();
    const api = client(server);
    const thread = await api.create("ada/drone", {
      view: "main",
      anchor: { kind: "point", x: 1, y: 2 },
      body: "Is this right?",
    });
    expect(thread.comments.map((c) => c.body)).toEqual(["Is this right?"]);
    const replied = await api.reply("ada/drone", thread.id, "Yes");
    expect(replied.comments).toHaveLength(2);
    const resolved = await api.resolve("ada/drone", thread.id, true);
    expect(resolved.resolvedAt).not.toBeNull();
    const reply = replied.comments[1]?.id ?? -1;
    expect((await api.edit("ada/drone", reply, "Yes!")).comments[1]?.body).toBe(
      "Yes!",
    );
    const deleted = await api.remove("ada/drone", reply);
    expect(deleted.comments[1]?.body).toBeNull();
    expect(await api.threads("ada/drone")).toHaveLength(1);
    expect(server.requests).toEqual([
      "POST /api/projects/ada/drone/threads",
      `POST /api/projects/ada/drone/threads/${String(thread.id)}/comments`,
      `PATCH /api/projects/ada/drone/threads/${String(thread.id)}`,
      `PATCH /api/projects/ada/drone/comments/${String(reply)}`,
      `DELETE /api/projects/ada/drone/comments/${String(reply)}`,
      "GET /api/projects/ada/drone/threads",
    ]);
  });

  it("pages the inbox and marks it read", async () => {
    const server = fakeThreadsServer({
      notifications: [3, 2, 1].map((id) => fakeNotification(id, "reply")),
    });
    const api = client(server);
    const first = await api.inbox({ limit: 2 });
    expect(first.notifications.map((n) => n.id)).toEqual([3, 2]);
    expect(first.next).toBe(2);
    expect(first.unread).toBe(3);
    const rest = await api.inbox({ before: first.next, limit: 2 });
    expect(rest.notifications.map((n) => n.id)).toEqual([1]);
    expect(rest.next).toBeNull();
    expect(await api.markRead([3])).toBe(2);
    expect(await api.markRead()).toBe(0);
  });

  it("throws the server's reason", async () => {
    const api = client(fakeThreadsServer({ failWith: 403 }));
    await expect(api.threads("ada/drone")).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe("ProjectThreads", () => {
  it("reads again only when the cursor moves, and keeps changes", async () => {
    const server = fakeThreadsServer({
      threads: [fakeThread(1, "main", [fakeComment(1, "hi")])],
    });
    const store = new ProjectThreads(
      new ThreadsClient({ fetch: server.fetch, headers: () => ({}) }),
    );
    await store.load("ada/drone", 5);
    await store.load("ada/drone", 5);
    expect(server.requests).toHaveLength(1);
    expect(store.threads).toHaveLength(1);
    await store.start("main", { kind: "point", x: 0, y: 0 }, "new");
    expect(store.threads).toHaveLength(2);
    await store.load("ada/drone", 6);
    expect(server.requests).toHaveLength(3);
  });

  it("moves a thread without replacing its discussion or resolution", async () => {
    const server = fakeThreadsServer({
      threads: [
        fakeThread(1, "main", [fakeComment(1, "hi")], {
          resolvedAt,
          outdated: true,
        }),
      ],
    });
    const store = new ProjectThreads(client(server));
    await store.load("ada/drone");
    const anchor = { kind: "point" as const, x: -10, y: 80 };
    await store.move(1, anchor);
    expect(store.threads[0]).toMatchObject({
      anchor,
      resolvedAt,
      outdated: false,
      comments: [{ body: "hi" }],
    });
  });

  it("keeps a failure as an error", async () => {
    const store = new ProjectThreads(
      new ThreadsClient({
        fetch: fakeThreadsServer({ failWith: 500 }).fetch,
        headers: () => ({}),
      }),
    );
    await store.load("ada/drone");
    expect(store.loaded).toBe(true);
    expect(store.error).toBe("broken");
  });
});

// The same cases are asserted by `node_key_strips_the_leading_slash` and
// `view_labels_name_the_view_file` in crates/rhizome-server (database/threads.rs).
describe("keys the server shares", () => {
  it("strip the leading slash of a node key", () => {
    for (const [key, expected] of [
      ["/quadcopter/drone", "quadcopter/drone"],
      ["quadcopter/drone", "quadcopter/drone"],
      ["//drone", "drone"],
      ["", ""],
    ] as const) {
      expect(nodeKey(key)).toBe(expected);
    }
  });

  it("name a view by its file's name", () => {
    for (const [path, expected] of [
      ["views/drone.hcl", "drone"],
      ["views/more/power.hcl", "power"],
    ] as const) {
      expect(viewLabelOf(path)).toBe(expected);
    }
    expect(viewLabelOf("main")).toBe("main");
  });
});

describe("resolving", () => {
  it("answers null when the change worked and why when it did not", async () => {
    const seen: boolean[] = [];
    expect(
      await attemptResolve(true, (resolved) => {
        seen.push(resolved);
        return Promise.resolve();
      }),
    ).toBeNull();
    expect(seen).toEqual([true]);
    expect(
      await attemptResolve(false, () => Promise.reject(new Error("offline"))),
    ).toBe("offline");
    expect(
      await attemptResolve(false, () => Promise.reject(new Error(""))),
    ).toBe("");
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the case under test
    expect(await attemptResolve(true, () => Promise.reject("x"))).toBe(
      "Could not update thread.",
    );
  });
});
