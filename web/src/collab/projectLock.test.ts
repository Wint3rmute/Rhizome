// Protocol tests for the live project state: the socket's notices, its
// reconnects, the lock and its loss — all against a fake server, no
// network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LIVE_HIDDEN_CLOSE_MS,
  LIVE_CONNECT_TIMEOUT_MS,
  LIVE_IDLE_CLOSE_MS,
  LIVE_RECONNECT_MAX_MS,
  LIVE_RECONNECT_MS,
  LIVE_SIGNED_OUT,
  LOCK_NOTICE_QUIET_MS,
  type LiveSocket,
  ProjectLock,
} from "./projectLock.svelte";
import { liveUrl } from "./liveUrl";
import { LiveStatusTracker } from "../liveStatus";

// The tab under test, and the identity headers it sends.
const MY_TAB = "tab-a";
const me = (): Record<string, string> => ({
  "x-rhizome-tab": MY_TAB,
  "x-rhizome-name": "alice",
});

/** One socket the fake server accepted. */
interface FakeSocket extends LiveSocket {
  url: string;
  /** The tab named in `hello`. */
  tab: string | null;
  /** Whether it came with a session cookie. */
  session: boolean;
  /** The projects it follows. */
  followed: Set<string>;
  closed: boolean;
  /** Every message the tab sent. */
  sent: Record<string, unknown>[];
}

/**
 * A fake rhizome-server: one project's state, the live sockets following
 * it, and the lock's REST routes. The server tells holders apart by session
 * plus tab; the fake has no cookies, so the tab alone stands in for both,
 * and a socket without a session recognises nobody.
 */
function makeFakeServer() {
  const project = {
    id: "local/drone",
    version: "v1",
    holderTab: null as string | null,
    lockedBy: null as string | null,
    role: undefined as string | undefined,
    threads: undefined as number | undefined,
    activity: undefined as number | undefined,
  };
  const sockets: FakeSocket[] = [];
  const calls: { method: string; url: string; tab: string | null }[] = [];
  const server = {
    project,
    sockets,
    calls,
    /** Refuses new sockets, as an unreachable server does. */
    down: false,
    /** Neither opens nor refuses new sockets, as a stuck proxy does. */
    hang: false,
    /** Whether new sockets come with a session cookie. */
    session: true,
    /** The account's handle, told on connect; undefined without accounts. */
    account: undefined as string | null | undefined,
    /** The account's unread count, told on connect; none without one. */
    unread: undefined as number | undefined,
    connect(url: string): LiveSocket {
      const socket: FakeSocket = {
        url,
        tab: null,
        session: server.session,
        followed: new Set(),
        closed: false,
        sent: [],
        onopen: null,
        onmessage: null,
        onclose: null,
        send(data: string) {
          const message = JSON.parse(data) as Record<string, unknown>;
          socket.sent.push(message);
          receive(socket, message);
        },
        close() {
          if (socket.closed) return;
          socket.closed = true;
          later(() => socket.onclose?.({}));
        },
      };
      sockets.push(socket);
      if (server.hang) return socket;
      later(() => {
        if (server.down) {
          socket.closed = true;
          socket.onclose?.({});
          return;
        }
        socket.onopen?.({});
        deliver(socket, {
          type: "welcome",
          session: socket.session,
          ...(server.account !== undefined && { account: server.account }),
          ...(server.unread !== undefined && { unread: server.unread }),
        });
      });
      return socket;
    },
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const url = input instanceof Request ? input.url : input.toString();
      const tab = new Headers(init?.headers).get("x-rhizome-tab");
      calls.push({ method: init?.method ?? "GET", url, tab });
      const heldElsewhere =
        project.holderTab !== null && project.holderTab !== tab;
      if (url.endsWith("/release")) {
        if (heldElsewhere) {
          return Promise.resolve(new Response(null, { status: 409 }));
        }
        server.hold(null, null);
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    },
    /** The open sockets. */
    open(): FakeSocket[] {
      return sockets.filter((socket) => !socket.closed);
    },
    /** Hands the lock to `tab`, shown as `name`, and tells the followers. */
    hold(tab: string | null, name: string | null): void {
      project.holderTab = tab;
      project.lockedBy = name;
      broadcast((socket) => ({ type: "lock", ...lockFields(socket) }));
    },
    /** A save by `tab` making `version`, naming its files when given. */
    save(
      tab: string,
      version: string,
      change?: { previous: string; paths: string[] },
    ): void {
      project.version = version;
      broadcast((socket) => ({
        type: "saved",
        version,
        yours: socket.session && socket.tab === tab,
        ...change,
      }));
    },
    /** A comment or another event: the followers get the new cursors. */
    comment(threads: number, activity: number): void {
      project.threads = threads;
      project.activity = activity;
      broadcast(() => ({ type: "cursors", threads, activity }));
    },
    /** The account's unread count moved: every socket hears it. */
    notify(unread: number): void {
      server.unread = unread;
      for (const socket of server.open()) {
        deliver(socket, { type: "inbox", unread });
      }
    },
    /** Who else views the project changed. */
    viewers(viewers: unknown[]): void {
      broadcast(() => ({ type: "presence", viewers }));
    },
    /** A new role for every follower: they get a fresh state. */
    grant(role: string): void {
      project.role = role;
      broadcast((socket) => stateOf(socket));
    },
    /** The project moved to `to`: the subscriptions end. */
    move(to: string): void {
      broadcast(() => ({ type: "moved", to }), true);
    },
    /** The project was deleted: the subscriptions end. */
    remove(): void {
      broadcast(() => ({ type: "deleted" }), true);
    },
    /** Access was taken away: the subscriptions end. */
    revoke(): void {
      broadcast(() => ({ type: "unavailable" }), true);
    },
    /** Drops every socket, as a restart does. */
    drop(): void {
      for (const socket of server.open()) {
        socket.closed = true;
        socket.onclose?.({});
      }
    },
  };

  function later(run: () => void): void {
    void Promise.resolve().then(run);
  }
  function deliver(socket: FakeSocket, message: Record<string, unknown>) {
    later(() => {
      if (!socket.closed) socket.onmessage?.({ data: JSON.stringify(message) });
    });
  }
  function lockFields(socket: FakeSocket) {
    return {
      lockedBy: project.lockedBy,
      lockedByYou:
        project.holderTab !== null &&
        socket.session &&
        socket.tab === project.holderTab,
    };
  }
  function stateOf(socket: FakeSocket): Record<string, unknown> {
    return {
      type: "state",
      version: project.version,
      ...lockFields(socket),
      ...(project.role !== undefined && { role: project.role }),
      ...(project.threads !== undefined && {
        threads: project.threads,
        activity: project.activity,
      }),
    };
  }
  function broadcast(
    message: (socket: FakeSocket) => Record<string, unknown>,
    ends = false,
  ): void {
    for (const socket of server.open()) {
      if (!socket.followed.has(project.id)) continue;
      deliver(socket, { project: project.id, ...message(socket) });
      if (ends) socket.followed.delete(project.id);
    }
  }
  function receive(socket: FakeSocket, message: Record<string, unknown>) {
    if (message.type === "hello") {
      socket.tab = typeof message.tab === "string" ? message.tab : null;
      return;
    }
    const id = message.project;
    if (message.type === "unsubscribe" && typeof id === "string") {
      socket.followed.delete(id);
      return;
    }
    if (message.type !== "subscribe") return;
    if (id !== project.id) {
      deliver(socket, { type: "unavailable", project: id });
      return;
    }
    socket.followed.add(id);
    deliver(socket, { project: id, ...stateOf(socket) });
  }

  return server;
}

type FakeServer = ReturnType<typeof makeFakeServer>;

/** A lock client following `local/drone` on `server`. */
function follow(
  server: FakeServer,
  projectId = "local/drone",
  live = new LiveStatusTracker(),
): ProjectLock {
  const lock = new ProjectLock(live);
  lock.me = "alice";
  lock.start(
    projectId,
    "http://server",
    (input, init) => server.fetch(input, init),
    me,
    (url) => server.connect(url),
  );
  return lock;
}

/** Lets the fake's queued deliveries arrive. */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("ProjectLock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("stays lock-free without a server backend", async () => {
    const lock = new ProjectLock();
    lock.me = "alice";
    const connect = vi.fn();
    lock.start("local/drone", null, undefined, me, connect);
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MAX_MS);
    expect(connect).not.toHaveBeenCalled();
    expect(lock.active).toBe(false);
    expect(lock.readonly).toBe(false);
    expect(lock.version).toBeNull();
    expect(lock.status).toBe("off");
    lock.stop();
  });

  it("opens the server's socket address", () => {
    expect(liveUrl("http://server/")).toBe("ws://server/api/live");
    expect(liveUrl("https://rhizome.example")).toBe(
      "wss://rhizome.example/api/live",
    );
  });

  it("names its tab, follows the project and takes its state", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    expect(lock.status).toBe("connecting");
    await settle();
    expect(lock.status).toBe("open");
    const [socket] = server.sockets;
    expect(socket?.url).toBe("ws://server/api/live");
    expect(socket?.sent).toEqual([
      { type: "hello", tab: MY_TAB },
      {
        type: "presence",
        name: "alice",
        project: "local/drone",
        view: null,
        hidden: false,
      },
      { type: "subscribe", project: "local/drone", view: null },
    ]);
    expect(lock.version).toBe("v1");
    expect(lock.lockedBy).toBeNull();
    expect(lock.readonly).toBe(false);
    lock.stop();
    lock.shutDown();
  });

  it("follows the lock as it changes hands, without polling", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();

    server.hold("tab-b", "bob");
    await settle();
    expect(lock.lockedBy).toBe("bob");
    expect(lock.readonly).toBe(true);
    expect(lock.holding).toBe(false);

    // Another tab of the same person is someone else too, and holding it
    // under another name is still holding it.
    server.hold("tab-b", "alice");
    await settle();
    expect(lock.readonly).toBe(true);
    server.hold(MY_TAB, "alice renamed");
    await settle();
    expect(lock.holding).toBe(true);
    expect(lock.readonly).toBe(false);

    server.hold(null, null);
    await settle();
    expect(lock.lockedBy).toBeNull();
    // Only the socket carried all that.
    expect(server.calls).toEqual([]);
    lock.stop();
    lock.shutDown();
  });

  it("announces a lock taken by someone else, but not its own", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    const announced: string[] = [];
    lock.onLockedElsewhere = (holder) => announced.push(holder);
    await settle();

    server.hold(MY_TAB, "alice");
    await settle();
    expect(announced).toEqual([]);
    server.hold(null, null);
    server.hold("tab-b", "bob");
    await settle();
    expect(announced).toEqual(["bob"]);

    // It passes straight on to an AI, and a fresh state repeats who has it.
    server.hold("mcp#1", "Ada via claude-code");
    await settle();
    void lock.refresh();
    await settle();
    expect(announced).toEqual(["bob", "Ada via claude-code"]);
    lock.stop();
    lock.shutDown();
  });

  it("does not announce a lock that was held when the project opened", async () => {
    const server = makeFakeServer();
    server.hold("tab-b", "bob");
    const lock = follow(server);
    const announced: string[] = [];
    lock.onLockedElsewhere = (holder) => announced.push(holder);
    await settle();
    expect(lock.lockedBy).toBe("bob");
    expect(announced).toEqual([]);
    lock.stop();
    lock.shutDown();
  });

  it("announces a holder who comes and goes only once in a while", async () => {
    // An AI's lock lapses between its edits.
    const server = makeFakeServer();
    const lock = follow(server);
    const announced: string[] = [];
    lock.onLockedElsewhere = (holder) => announced.push(holder);
    await settle();
    for (let edit = 0; edit < 3; edit += 1) {
      server.hold("mcp", "AI");
      await settle();
      server.hold(null, null);
      await vi.advanceTimersByTimeAsync(LOCK_NOTICE_QUIET_MS - 1);
    }
    expect(announced).toEqual(["AI"]);

    await vi.advanceTimersByTimeAsync(1);
    server.hold("mcp", "AI");
    await settle();
    expect(announced).toEqual(["AI", "AI"]);
    lock.stop();
    lock.shutDown();
  });

  it("tells its own saves from everyone else's", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();

    server.save("tab-b", "v2");
    await settle();
    expect(lock.version).toBe("v2");
    expect(lock.remoteChanges).toBe(1);

    server.save(MY_TAB, "v3");
    await settle();
    expect(lock.version).toBe("v3");
    expect(lock.remoteChanges).toBe(1);
    lock.stop();
    lock.shutDown();
  });

  it("notices a change by another program while it holds the lock", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    server.hold(MY_TAB, "alice");
    server.save("", "v2");
    await settle();
    expect(lock.holding).toBe(true);
    expect(lock.remoteChanges).toBe(1);
    lock.stop();
    lock.shutDown();
  });

  it("does not take a version that comes back for its own", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    lock.beginSave("local/drone");
    server.save(MY_TAB, "a");
    lock.endSave("local/drone", "a");
    await settle();
    expect(lock.remoteChanges).toBe(0);

    // Another tab changes the project and changes it back.
    server.save("tab-b", "b");
    await settle();
    server.save("tab-b", "a");
    await settle();
    expect(lock.remoteChanges).toBe(2);
    lock.stop();
    lock.shutDown();
  });

  it("decides whose save it was once its own is answered", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();

    // The folder watch saw our save before the server announced it as ours.
    lock.beginSave("local/drone");
    server.save("", "v2");
    await settle();
    lock.endSave("local/drone", "v2");
    server.save(MY_TAB, "v2");
    await settle();
    expect(lock.version).toBe("v2");
    expect(lock.remoteChanges).toBe(0);

    // Someone else's change while ours is on its way (it will be refused).
    const heard: string[] = [];
    lock.onRemoteSave = (_, save) => heard.push(save.version);
    lock.beginSave("local/drone");
    server.save("", "v3");
    await settle();
    expect(lock.remoteChanges).toBe(0);
    lock.endSave("local/drone", null);
    expect(lock.version).toBe("v3");
    expect(lock.remoteChanges).toBe(1);
    expect(heard).toEqual(["v3"]);
    lock.stop();
    lock.shutDown();
  });

  it("passes on which files someone else's save changed, before the version moves", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    const heard: unknown[] = [];
    lock.onRemoteSave = (projectId, save) => {
      heard.push([projectId, save, lock.version]);
    };

    server.save("tab-b", "v2", { previous: "v1", paths: ["views/a.hcl"] });
    await settle();
    server.save("tab-b", "v3");
    await settle();
    server.save(MY_TAB, "v4", { previous: "v3", paths: ["main.hcl"] });
    await settle();

    expect(heard).toEqual([
      [
        lock.projectId,
        { version: "v2", previous: "v1", paths: ["views/a.hcl"] },
        "v1",
      ],
      [lock.projectId, { version: "v3" }, "v2"],
    ]);
    lock.stop();
    lock.shutDown();
  });

  it("knows its own saves and lock before the socket has a session", async () => {
    // A tab that has changed nothing yet has no session: the server cannot
    // tell its saves and lock from anyone else's.
    const server = makeFakeServer();
    server.session = false;
    const lock = follow(server);
    await settle();

    lock.beginSave("local/drone");
    server.hold(MY_TAB, "alice");
    server.save(MY_TAB, "v2");
    await settle();
    expect(lock.remoteChanges).toBe(0);
    expect(lock.holding).toBe(true);
    expect(lock.readonly).toBe(false);

    // The save made the session: the socket reconnects to pick it up.
    server.session = true;
    lock.endSave("local/drone", "v2");
    await settle();
    expect(server.open()).toHaveLength(1);
    expect(server.open()[0]?.session).toBe(true);
    expect(lock.holding).toBe(true);
    expect(lock.version).toBe("v2");
    expect(lock.remoteChanges).toBe(0);

    // With nothing in flight, someone else's save is theirs again.
    server.hold(null, null);
    server.save("tab-b", "v3");
    await settle();
    expect(lock.remoteChanges).toBe(1);
    lock.stop();
    lock.shutDown();
  });

  it("knows its lock after a first save that was refused", async () => {
    const server = makeFakeServer();
    server.session = false;
    const lock = follow(server);
    await settle();

    // The refused save made the session and took the lock all the same.
    lock.beginSave("local/drone");
    server.hold(MY_TAB, "alice");
    server.session = true;
    lock.endSave("local/drone", null);
    const refreshed = lock.refresh();
    await settle();
    await refreshed;
    expect(lock.holding).toBe(true);
    expect(lock.readonly).toBe(false);
    lock.stop();
    lock.shutDown();
  });

  it("keeps viewers read-only even while nobody holds the project", async () => {
    const server = makeFakeServer();
    server.project.role = "viewer";
    const lock = follow(server);
    await settle();
    expect(lock.role).toBe("viewer");
    expect(lock.lockedBy).toBeNull();
    expect(lock.readonly).toBe(true);

    // Granted Editor while the project is open: editable at once.
    server.grant("editor");
    await settle();
    expect(lock.role).toBe("editor");
    expect(lock.readonly).toBe(false);
    lock.stop();
    expect(lock.role).toBeNull();
    lock.shutDown();
  });

  it("reports moves, deletions and lost access", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();

    server.move("team/quad");
    await settle();
    expect(lock.movedTo).toBe("team/quad");

    // Following the new address starts afresh on the same socket.
    server.project.id = "team/quad";
    lock.start(
      "team/quad",
      "http://server",
      (input, init) => server.fetch(input, init),
      me,
      (url) => server.connect(url),
    );
    await settle();
    expect(server.sockets).toHaveLength(1);
    expect(lock.movedTo).toBeNull();
    expect(lock.version).toBe("v1");

    server.remove();
    await settle();
    expect(lock.deleted).toBe(true);
    lock.stop();
    expect(lock.deleted).toBe(false);

    lock.start(
      "team/quad",
      "http://server",
      (input, init) => server.fetch(input, init),
      me,
      (url) => server.connect(url),
    );
    await settle();
    server.revoke();
    await settle();
    expect(lock.unavailable).toBe(true);
    expect(lock.role).toBeNull();
    lock.stop();
    lock.shutDown();
  });

  it("keeps quiet about a rename or deletion of its own", async () => {
    // The page that renames or deletes the project goes on by itself.
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    lock.noteOwnMove("local/drone");
    server.move("local/quad");
    await settle();
    expect(lock.movedTo).toBeNull();
    lock.stop();
    lock.shutDown();

    const again = follow(server);
    await settle();
    again.noteOwnMove("local/drone");
    server.remove();
    await settle();
    expect(again.deleted).toBe(false);
    again.stop();
    again.shutDown();
  });

  it("reconnects with growing delays and catches up on the state", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();

    server.down = true;
    server.drop();
    server.save("tab-b", "v2");
    await settle();
    expect(lock.status).toBe("reconnecting");
    expect(lock.reconnectAttempt).toBe(1);
    // 1 s, then 2 s, then 4 s: each attempt fails.
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MS);
    expect(server.sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MS);
    expect(server.sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MS);
    expect(server.sockets).toHaveLength(3);
    expect(lock.reconnectAttempt).toBe(3);

    // Back up: the state it resubscribes to has the save it missed.
    server.down = false;
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MS * 4);
    expect(server.sockets).toHaveLength(4);
    expect(lock.status).toBe("open");
    expect(lock.reconnectAttempt).toBe(0);
    expect(lock.version).toBe("v2");
    expect(lock.remoteChanges).toBe(1);
    lock.stop();
    lock.shutDown();
  });

  it("reports the connection to the status bar", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const server = makeFakeServer();
    const live = new LiveStatusTracker(() => Date.now());
    const lock = follow(server, "local/drone", live);
    expect(live.snapshot().state).toBe("connecting");
    await settle();
    expect(live.snapshot()).toMatchObject({
      state: "open",
      projects: ["local/drone"],
    });
    server.save("tab-b", "v2");
    await settle();
    expect(live.snapshot().lastNoticeAt).not.toBeNull();

    server.down = true;
    server.drop();
    await settle();
    expect(live.snapshot()).toMatchObject({
      state: "reconnecting",
      attempt: 1,
      nextRetryAt: Date.now() + LIVE_RECONNECT_MS,
    });

    server.down = false;
    lock.reconnect();
    await settle();
    expect(live.snapshot().state).toBe("open");
    lock.stop();
    expect(live.snapshot().projects).toEqual([]);
    lock.shutDown();
    expect(live.snapshot().state).toBe("off");
  });

  it("gives up an attempt that never opens and tries again", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const server = makeFakeServer();
    server.hang = true;
    const lock = follow(server);
    await vi.advanceTimersByTimeAsync(LIVE_CONNECT_TIMEOUT_MS - 1);
    expect(lock.status).toBe("connecting");
    await vi.advanceTimersByTimeAsync(1);
    expect(lock.status).toBe("reconnecting");
    expect(server.sockets[0]?.closed).toBe(true);

    server.hang = false;
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MS);
    expect(lock.status).toBe("open");
    expect(lock.version).toBe("v1");
    lock.stop();
    lock.shutDown();
  });

  it("caps the reconnect delay", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const server = makeFakeServer();
    server.down = true;
    const lock = follow(server);
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MAX_MS * 4);
    const before = server.sockets.length;
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MAX_MS);
    expect(server.sockets.length - before).toBe(1);
    lock.stop();
    lock.shutDown();
  });

  it("reconnects at once when asked", async () => {
    const server = makeFakeServer();
    server.down = true;
    const lock = follow(server);
    await settle();
    expect(lock.status).toBe("reconnecting");
    server.down = false;
    lock.reconnect();
    await settle();
    expect(lock.status).toBe("open");
    expect(lock.version).toBe("v1");
    lock.stop();
    lock.shutDown();
  });

  it("comes back at once as who it is when its session ended", async () => {
    const server = makeFakeServer();
    server.account = "ada";
    server.unread = 3;
    const lock = follow(server);
    const accounts: (string | null)[] = [];
    lock.onAccount = (handle) => accounts.push(handle);
    await settle();
    expect(lock.unread).toBe(3);

    server.account = null;
    server.unread = undefined;
    const [socket] = server.open();
    if (socket === undefined) throw new Error("no socket");
    socket.closed = true;
    socket.onclose?.({ code: LIVE_SIGNED_OUT });
    expect(lock.unread).toBeNull();
    await settle();
    expect(lock.status).toBe("open");
    expect(server.sockets).toHaveLength(2);
    expect(accounts).toEqual(["ada", null]);
    lock.stop();
    lock.shutDown();
  });

  it("opens a new socket when this tab's account changes", async () => {
    const server = makeFakeServer();
    server.account = null;
    const lock = follow(server);
    await settle();
    lock.accountChanged(null);
    expect(server.sockets).toHaveLength(1);
    server.account = "ada";
    lock.accountChanged("ada");
    await settle();
    expect(server.sockets).toHaveLength(2);
    expect(server.open()).toHaveLength(1);
    // The socket is Ada's now: nothing more to do.
    lock.accountChanged("ada");
    expect(server.sockets).toHaveLength(2);
    lock.stop();
    lock.shutDown();
  });

  it("closes a hidden tab's socket and reopens it on return", async () => {
    // Unit tests run without a DOM: a stand-in document is enough.
    const page = Object.assign(new EventTarget(), {
      visibilityState: "visible",
    });
    vi.stubGlobal("document", page);
    const hide = (state: DocumentVisibilityState) => {
      page.visibilityState = state;
      page.dispatchEvent(new Event("visibilitychange"));
    };
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();

    hide("hidden");
    await vi.advanceTimersByTimeAsync(LIVE_HIDDEN_CLOSE_MS - 1);
    expect(server.open()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.open()).toHaveLength(0);
    expect(lock.status).toBe("off");
    // Parked, not dropped: no reconnect while hidden.
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MAX_MS * 2);
    expect(server.sockets).toHaveLength(1);

    server.save("tab-b", "v2");
    hide("visible");
    await settle();
    expect(server.open()).toHaveLength(1);
    expect(lock.status).toBe("open");
    expect(lock.version).toBe("v2");
    lock.stop();
    lock.shutDown();
  });

  it("closes the socket of a tab opened in the background after a while", async () => {
    const page = Object.assign(new EventTarget(), {
      visibilityState: "hidden",
    });
    vi.stubGlobal("document", page);
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    expect(lock.status).toBe("open");
    await vi.advanceTimersByTimeAsync(LIVE_HIDDEN_CLOSE_MS);
    expect(server.open()).toHaveLength(0);
    expect(lock.status).toBe("off");

    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(lock.status).toBe("open");
    lock.stop();
    lock.shutDown();
  });

  it("follows the project again when the browser brings the page back", async () => {
    vi.stubGlobal("window", new EventTarget());
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    window.dispatchEvent(new Event("pagehide"));
    expect(server.open()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MAX_MS * 2);
    expect(server.sockets).toHaveLength(1);

    // Someone else saves and takes the lock while the page is away.
    server.save("tab-b", "v2");
    server.hold("tab-b", "bob");
    window.dispatchEvent(new Event("pageshow"));
    await settle();
    expect(server.open()).toHaveLength(1);
    expect([lock.version, lock.lockedBy]).toEqual(["v2", "bob"]);
    // The page shows the old files, so it has to read the project again.
    expect(lock.remoteChanges).toBe(1);
    lock.stop();
    lock.shutDown();
    window.dispatchEvent(new Event("pageshow"));
    expect(server.sockets).toHaveLength(2);
  });

  it("keeps the socket across a project switch and closes it when idle", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    lock.stop();
    expect(server.sockets[0]?.sent.at(-1)).toEqual({
      type: "unsubscribe",
      project: "local/drone",
    });
    expect(lock.version).toBeNull();
    lock.start(
      "local/drone",
      "http://server",
      (input, init) => server.fetch(input, init),
      me,
      (url) => server.connect(url),
    );
    await settle();
    expect(server.sockets).toHaveLength(1);
    expect(lock.version).toBe("v1");

    lock.stop();
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_CLOSE_MS);
    expect(server.open()).toHaveLength(0);
    expect(lock.status).toBe("off");
  });

  it("tells what it shows and learns who else is viewing", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    lock.setView("local/drone", "Modeling › drone.hcl");
    lock.setView("local/drone", "Modeling › drone.hcl");
    const presence = server.sockets[0]?.sent.filter(
      (m) => m.type === "presence",
    );
    expect(presence?.at(-1)).toEqual({
      type: "presence",
      name: "alice",
      project: "local/drone",
      view: "Modeling › drone.hcl",
      hidden: false,
    });
    // An unchanged view is not sent again.
    expect(presence).toHaveLength(2);

    server.viewers([
      { name: "Bob", guest: true, view: "Code", hidden: false, holding: true },
      { nope: 1 },
    ]);
    await settle();
    expect(lock.viewers).toEqual([
      { name: "Bob", guest: true, view: "Code", hidden: false, holding: true },
    ]);
    lock.stop();
    expect(lock.viewers).toEqual([]);
    lock.shutDown();
  });

  it("never tells a project's viewers what it showed of another", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    lock.setView("local/drone", "Code › secret.hcl");
    const before = server.sockets[0]?.sent.length;
    // The next project opens on the same socket before its page is known.
    lock.start(
      "local/shared",
      "http://server",
      (input, init) => server.fetch(input, init),
      me,
      (url) => server.connect(url),
    );
    lock.setView("local/shared", "Overview");
    await settle();
    expect(server.sockets).toHaveLength(1);
    expect(server.sockets[0]?.sent.slice(before)).toEqual([
      { type: "unsubscribe", project: "local/drone" },
      { type: "subscribe", project: "local/shared", view: null },
      {
        type: "presence",
        name: "alice",
        project: "local/shared",
        view: "Overview",
        hidden: false,
      },
    ]);
    lock.stop();
    lock.shutDown();
  });

  it("follows threads and activity as they change", async () => {
    const server = makeFakeServer();
    server.project.threads = 1;
    server.project.activity = 2;
    const lock = follow(server);
    await settle();
    expect([lock.threadsCursor, lock.activityCursor]).toEqual([1, 2]);

    server.comment(5, 5);
    await settle();
    expect([lock.threadsCursor, lock.activityCursor]).toEqual([5, 5]);
    lock.stop();
    lock.shutDown();
  });

  it("keeps the socket open for the inbox without a project", async () => {
    const server = makeFakeServer();
    server.unread = 2;
    const lock = new ProjectLock(new LiveStatusTracker());
    const unwatch = lock.watchInbox("http://server", (url) =>
      server.connect(url),
    );
    await settle();
    expect(server.open()).toHaveLength(1);
    expect(lock.unread).toBe(2);

    server.notify(3);
    await settle();
    expect(lock.unread).toBe(3);

    // Opening and leaving a project reuses the socket, and the bell keeps
    // it open after the project is gone.
    lock.start(
      "local/drone",
      "http://server",
      (input, init) => server.fetch(input, init),
      me,
      (url) => server.connect(url),
    );
    await settle();
    lock.stop();
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_CLOSE_MS);
    expect(server.sockets).toHaveLength(1);
    expect(server.open()).toHaveLength(1);

    // A dropped socket reconnects for the inbox alone.
    server.drop();
    await vi.advanceTimersByTimeAsync(LIVE_RECONNECT_MS);
    expect(server.open()).toHaveLength(1);

    unwatch();
    unwatch();
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_CLOSE_MS);
    expect(server.open()).toHaveLength(0);
    expect(lock.status).toBe("off");
  });

  it("is read-only while a refused write is recovered from", async () => {
    const server = makeFakeServer();
    const lock = follow(server);
    await settle();
    expect(lock.readonly).toBe(false);
    let reloaded = (): void => undefined;
    const reload = new Promise<void>((resolve) => (reloaded = resolve));
    // Two at once: read-only until both are done.
    const first = lock.whileRecovering(() => Promise.resolve());
    const second = lock.whileRecovering(() => reload);
    expect(lock.readonly).toBe(true);
    await first;
    expect(lock.readonly).toBe(true);
    reloaded();
    await second;
    expect(lock.readonly).toBe(false);
    // A reload that fails must not leave the editors stuck.
    await expect(
      lock.whileRecovering(() => Promise.reject(new Error("offline"))),
    ).rejects.toThrow("offline");
    expect(lock.readonly).toBe(false);
  });

  it("sends no heartbeats while holding: the socket keeps the lease", async () => {
    const server = makeFakeServer();
    server.project.holderTab = MY_TAB;
    server.project.lockedBy = "alice";
    const lock = follow(server);
    await settle();
    expect(lock.holding).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.calls).toEqual([]);
    lock.stop();
    lock.shutDown();
  });

  it("unlock frees a held lock and the badge flips at once", async () => {
    const server = makeFakeServer();
    server.project.holderTab = MY_TAB;
    server.project.lockedBy = "alice";
    const lock = follow(server);
    await settle();
    expect(lock.holding).toBe(true);

    await lock.unlock();
    const goodbye = server.calls.find((c) => c.url.endsWith("/release"));
    expect(goodbye).toMatchObject({ method: "POST", tab: MY_TAB });
    expect(lock.lockedBy).toBeNull();
    expect(lock.holding).toBe(false);
    lock.stop();
    lock.shutDown();
  });
});
