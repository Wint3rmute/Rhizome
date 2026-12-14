// Protocol tests for the lock client: polling transitions, heartbeat
// renewal, and loss — all against a fake server, no network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCK_HEARTBEAT_MS,
  LOCK_POLL_MAX_MS,
  LOCK_POLL_MS,
  ProjectLock,
  shouldReloadForVersion,
} from "./projectLock.svelte";

interface FakeServer {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  calls: {
    method: string;
    url: string;
    tab: string | null;
    name: string | null;
  }[];
  /** The lock as the server keeps it: the holding tab and the name shown. */
  state: {
    version: string;
    holderTab: string | null;
    lockedBy: string | null;
    down: boolean;
    /** The caller's role, when the server reports one (database mode). */
    role?: string;
    /** The address the state answers for (differs after a move). */
    id?: string;
  };
}

// The tab under test, and the identity headers it sends.
const MY_TAB = "tab-a";
const me = (): Record<string, string> => ({
  "x-rhizome-tab": MY_TAB,
  "x-rhizome-name": "alice",
});

/** Hands the lock to `tab`, shown as `name`. */
function holdAs(fake: FakeServer, tab: string, name: string): void {
  fake.state.holderTab = tab;
  fake.state.lockedBy = name;
}

// The server tells holders apart by session plus tab; the fake has no
// cookies, so the tab alone stands in for both.
function makeFakeServer(): FakeServer {
  const calls: FakeServer["calls"] = [];
  const state: FakeServer["state"] = {
    version: "v1",
    holderTab: null,
    lockedBy: null,
    down: false,
  };
  const fetch = (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const tab = headers.get("x-rhizome-tab");
    const name = headers.get("x-rhizome-name");
    calls.push({ method, url, tab, name });
    if (state.down) return Promise.reject(new Error("network down"));
    const heldElsewhere = state.holderTab !== null && state.holderTab !== tab;
    if (url.endsWith("/state")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            version: state.version,
            lockedBy: state.lockedBy,
            lockedByYou: state.holderTab !== null && state.holderTab === tab,
            role: state.role,
            id: state.id,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    }
    if (url.endsWith("/heartbeat")) {
      if (heldElsewhere) {
        return Promise.resolve(new Response("conflict", { status: 409 }));
      }
      state.holderTab = tab;
      state.lockedBy = name;
      return Promise.resolve(
        new Response(JSON.stringify({ lockedBy: name, lockedByYou: true }), {
          status: 200,
        }),
      );
    }
    if (url.endsWith("/release")) {
      if (heldElsewhere) {
        return Promise.resolve(new Response("conflict", { status: 409 }));
      }
      state.holderTab = null;
      state.lockedBy = null;
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.resolve(new Response("not found", { status: 404 }));
  };
  return { fetch, calls, state };
}

describe("ProjectLock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays lock-free without a server backend", async () => {
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", null);
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS * 3);
    expect(lock.active).toBe(false);
    expect(lock.readonly).toBe(false);
    expect(lock.version).toBeNull();
    lock.stop();
  });

  it("bumps the poll counter after every completed poll", async () => {
    const fake = makeFakeServer();
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server", fake.fetch, me);
    const first = lock.pollSeq;
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS);
    expect(lock.pollSeq).toBeGreaterThan(first);
    lock.stop();
  });

  it("decides follower reloads from version, holder, and busyness", () => {
    // Unknown or unchanged versions never reload; the holder never
    // reloads (they only ever see their own writes); a busy page defers
    // and the next poll retries.
    const idleFollower = { mine: false, busy: false };
    expect(shouldReloadForVersion(null, "v2", idleFollower)).toBe(false);
    expect(shouldReloadForVersion("v1", null, idleFollower)).toBe(false);
    expect(shouldReloadForVersion("v1", "v1", idleFollower)).toBe(false);
    expect(
      shouldReloadForVersion("v1", "v2", { mine: true, busy: false }),
    ).toBe(false);
    expect(
      shouldReloadForVersion("v1", "v2", { mine: false, busy: true }),
    ).toBe(false);
    expect(shouldReloadForVersion("v1", "v2", idleFollower)).toBe(true);
  });

  it("polls the state and derives readonly for foreign holders", async () => {
    const fake = makeFakeServer();
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(0);
    expect(lock.version).toBe("v1");
    expect(lock.readonly).toBe(false);

    holdAs(fake, "tab-b", "bob");
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS);
    expect(lock.lockedBy).toBe("bob");
    expect(lock.readonly).toBe(true);
    expect(lock.holding).toBe(false);

    holdAs(fake, MY_TAB, "alice");
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS);
    expect(lock.readonly).toBe(false);
    expect(lock.holding).toBe(true);
    lock.stop();
  });

  it("keeps viewers read-only even while nobody holds the project", async () => {
    const fake = makeFakeServer();
    fake.state.role = "viewer";
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("ada/drone", "http://server", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(0);
    expect(lock.role).toBe("viewer");
    expect(lock.lockedBy).toBeNull();
    expect(lock.readonly).toBe(true);

    // Granted Editor while the project is open: editable on the next poll.
    fake.state.role = "editor";
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS);
    expect(lock.role).toBe("editor");
    expect(lock.readonly).toBe(false);
    lock.stop();
    expect(lock.role).toBeNull();
  });

  it("reports where a project moved while it was open", async () => {
    // The state request follows the server's redirect, so the body names
    // the project's new address.
    const fake = makeFakeServer();
    fake.state.id = "ada/drone";
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("ada/drone", "http://server", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(0);
    expect(lock.movedTo).toBeNull();

    fake.state.id = "team/quad";
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS);
    expect(lock.movedTo).toBe("team/quad");
    lock.stop();
    expect(lock.movedTo).toBeNull();
  });

  it("tells holders apart by tab, not by name", async () => {
    // Another tab of the same person (same display name) holds the project:
    // this tab is a follower like anyone else's.
    const fake = makeFakeServer();
    holdAs(fake, "tab-b", "alice");
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(0);
    expect(lock.lockedBy).toBe("alice");
    expect(lock.lockedByYou).toBe(false);
    expect(lock.readonly).toBe(true);
    expect(lock.holding).toBe(false);

    // Holding it under another name is still holding it (a rename keeps
    // the lock).
    holdAs(fake, MY_TAB, "alice renamed");
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS);
    expect(lock.lockedByYou).toBe(true);
    expect(lock.holding).toBe(true);
    expect(lock.readonly).toBe(false);
    lock.stop();
  });

  it("asks the project's namespaced address with the tab and the name", async () => {
    const fake = makeFakeServer();
    holdAs(fake, MY_TAB, "alice");
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server/", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(LOCK_HEARTBEAT_MS);
    await lock.release();
    const sent = fake.calls.map((c) => `${c.method} ${c.url}`);
    expect(sent).toContain("GET http://server/api/projects/local/drone/state");
    expect(sent).toContain(
      "POST http://server/api/projects/local/drone/heartbeat",
    );
    expect(sent).toContain(
      "POST http://server/api/projects/local/drone/release",
    );
    for (const call of fake.calls) {
      expect(call.tab).toBe(MY_TAB);
      expect(call.name).toBe("alice");
    }
    lock.stop();
  });

  it("heartbeats while holding and stops once someone else holds it", async () => {
    const fake = makeFakeServer();
    holdAs(fake, MY_TAB, "alice");
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(0);
    expect(lock.holding).toBe(true);

    const heartbeats = () =>
      fake.calls.filter((c) => c.url.endsWith("/heartbeat"));
    await vi.advanceTimersByTimeAsync(LOCK_HEARTBEAT_MS);
    expect(heartbeats()).toHaveLength(1);
    expect(heartbeats()[0]?.tab).toBe(MY_TAB);

    // Someone else takes it: the next poll flips the badge, and with
    // `holding` false no further heartbeat goes out.
    holdAs(fake, "tab-b", "bob");
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS);
    expect(lock.lockedBy).toBe("bob");
    expect(lock.readonly).toBe(true);
    await vi.advanceTimersByTimeAsync(LOCK_HEARTBEAT_MS * 2);
    expect(heartbeats()).toHaveLength(1);
    lock.stop();
  });

  it("does not heartbeat when someone else holds the lock", async () => {
    const fake = makeFakeServer();
    holdAs(fake, "tab-b", "bob");
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(LOCK_HEARTBEAT_MS * 2);
    expect(fake.calls.filter((c) => c.url.endsWith("/heartbeat"))).toEqual([]);
    lock.stop();
  });

  it("stop clears the state and the timers", async () => {
    const fake = makeFakeServer();
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(0);
    expect(lock.version).toBe("v1");
    lock.stop();
    expect(lock.active).toBe(false);
    expect(lock.version).toBeNull();
    expect(lock.lockedBy).toBeNull();
    const calls = fake.calls.length;
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS * 3);
    expect(fake.calls).toHaveLength(calls);
  });

  it("backs the poll off while the server is unreachable", async () => {
    const fake = makeFakeServer();
    fake.state.down = true;
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server", fake.fetch, me);
    // The immediate refresh fails; the chain backs off: 4s, 16s, 30s, …
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS);
    expect(fake.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS * 2);
    expect(fake.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS * 2);
    expect(fake.calls).toHaveLength(3);
    // Recovery resets the interval.
    fake.state.down = false;
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MAX_MS);
    expect(fake.calls).toHaveLength(4);
    expect(lock.version).toBe("v1");
    const steady = fake.calls.length;
    await vi.advanceTimersByTimeAsync(LOCK_POLL_MS);
    expect(fake.calls).toHaveLength(steady + 1);
    lock.stop();
  });

  it("sends a best-effort release on the way out", async () => {
    const fake = makeFakeServer();
    holdAs(fake, MY_TAB, "alice");
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(0);

    await lock.release();
    const goodbye = fake.calls.find((c) => c.url.endsWith("/release"));
    expect(goodbye?.method).toBe("POST");
    expect(goodbye?.tab).toBe(MY_TAB);
    lock.stop();
  });

  it("unlock frees a held lock and refreshes so the badge flips at once", async () => {
    const fake = makeFakeServer();
    holdAs(fake, MY_TAB, "alice");
    const lock = new ProjectLock();
    lock.me = "alice";
    lock.start("local/drone", "http://server", fake.fetch, me);
    await vi.advanceTimersByTimeAsync(0);
    expect(lock.holding).toBe(true);

    await lock.unlock();
    expect(
      fake.calls.some((c) => c.url.endsWith("/release") && c.method === "POST"),
    ).toBe(true);
    expect(lock.lockedBy).toBeNull();
    expect(lock.holding).toBe(false);
    lock.stop();
  });
});
