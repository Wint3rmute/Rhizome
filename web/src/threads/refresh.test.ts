// How the inbox and a project's threads cope with answers that fail, come out
// of order or miss a change made meanwhile.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeComment,
  fakeNotification,
  fakeThread,
} from "../testing/fakeThreadsServer";
import { Inbox } from "./inbox.svelte";
import { ProjectThreads } from "./projectThreads.svelte";
import { RETRY_DELAYS_MS } from "./retry";
import { ThreadsClient, type Inbox as InboxPage, type Thread } from "./threads";

/** One request that the test answers when it likes. */
interface Pending<T> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

/** A client whose reads wait for the test. */
class HeldClient extends ThreadsClient {
  readonly inboxReads: Pending<InboxPage>[] = [];
  readonly threadReads: Pending<Thread[]>[] = [];
  readonly marks: Pending<number>[] = [];

  override inbox(): Promise<InboxPage> {
    return new Promise((resolve, reject) => {
      this.inboxReads.push({ resolve, reject });
    });
  }
  override threads(): Promise<Thread[]> {
    return new Promise((resolve, reject) => {
      this.threadReads.push({ resolve, reject });
    });
  }
  override markRead(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.marks.push({ resolve, reject });
    });
  }
  override reply(): Promise<Thread> {
    return Promise.resolve(thread("hi", "a reply"));
  }
}

function page(ids: number[], next: number | null = null): InboxPage {
  return {
    notifications: ids.map((id) => fakeNotification(id, "reply")),
    unread: ids.length,
    next,
  };
}

function thread(...bodies: string[]): Thread {
  return fakeThread(
    1,
    "main",
    bodies.map((body, index) => fakeComment(index + 1, body)),
  );
}

/** Lets every answered promise run its course. */
const settled = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

const offline = new Error("offline");

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Inbox", () => {
  const ids = (inbox: Inbox): number[] => inbox.notifications.map((n) => n.id);

  it("keeps the newest read when an older one answers last", async () => {
    const client = new HeldClient();
    const inbox = new Inbox(client);
    void inbox.load();
    void inbox.load();
    client.inboxReads[1]?.resolve(page([2, 1]));
    await settled();
    client.inboxReads[0]?.resolve(page([1]));
    await settled();
    expect(ids(inbox)).toEqual([2, 1]);
    expect(inbox.unread).toBe(2);
  });

  it("recovers by itself when the first read fails", async () => {
    const client = new HeldClient();
    const inbox = new Inbox(client);
    void inbox.load();
    client.inboxReads[0]?.reject(offline);
    await settled();
    expect([inbox.loaded, inbox.failed]).toEqual([false, true]);

    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
    client.inboxReads[1]?.resolve(page([1]));
    await settled();
    expect([inbox.loaded, inbox.failed]).toEqual([true, false]);
    expect(ids(inbox)).toEqual([1]);
  });

  it("gives up after a few tries, until the count moves", async () => {
    const client = new HeldClient();
    const inbox = new Inbox(client);
    void inbox.load();
    for (let read = 0; read <= RETRY_DELAYS_MS.length; read += 1) {
      client.inboxReads[read]?.reject(offline);
      await vi.advanceTimersByTimeAsync(60_000);
    }
    const tried = RETRY_DELAYS_MS.length + 1;
    expect(client.inboxReads).toHaveLength(tried);
    inbox.follow(1);
    expect(client.inboxReads).toHaveLength(tried + 1);
  });

  it("reads again when the count moves during a read", async () => {
    const client = new HeldClient();
    const inbox = new Inbox(client);
    void inbox.load();
    inbox.follow(2);
    expect(client.inboxReads).toHaveLength(1);
    client.inboxReads[0]?.resolve(page([1]));
    await settled();
    client.inboxReads[1]?.resolve(page([2, 1]));
    await settled();
    expect(ids(inbox)).toEqual([2, 1]);
    // The count it shows is no news.
    inbox.follow(2);
    expect(client.inboxReads).toHaveLength(2);
  });

  it("does not bring back as unread what was marked read during a read", async () => {
    const client = new HeldClient();
    const inbox = new Inbox(client);
    void inbox.load();
    client.inboxReads[0]?.resolve(page([1]));
    await settled();

    void inbox.load();
    void inbox.markRead([1]);
    client.marks[0]?.resolve(0);
    await settled();
    client.inboxReads[1]?.resolve(page([1]));
    await settled();
    expect(inbox.unread).toBe(0);
    expect(inbox.notifications[0]?.read).toBe(true);
  });

  it("drops an older page when the list was read again meanwhile", async () => {
    const client = new HeldClient();
    const inbox = new Inbox(client);
    void inbox.load();
    client.inboxReads[0]?.resolve(page([3], 3));
    await settled();

    void inbox.more();
    void inbox.more();
    expect(client.inboxReads).toHaveLength(2);
    void inbox.load();
    client.inboxReads[2]?.resolve(page([4, 3], 3));
    client.inboxReads[1]?.resolve(page([2]));
    await settled();
    expect(ids(inbox)).toEqual([4, 3]);
    expect(inbox.next).toBe(3);
  });

  it("stops trying once disposed", async () => {
    const client = new HeldClient();
    const inbox = new Inbox(client);
    void inbox.load();
    client.inboxReads[0]?.reject(offline);
    await settled();
    inbox.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.inboxReads).toHaveLength(1);
  });
});

describe("ProjectThreads", () => {
  const bodies = (store: ProjectThreads): (string | null)[] =>
    store.threads.flatMap((t) => t.comments.map((comment) => comment.body));

  it("keeps the newest read when an older one answers last", async () => {
    const client = new HeldClient();
    const store = new ProjectThreads(client);
    void store.load("ada/drone", 1);
    void store.load("ada/drone", 2);
    client.threadReads[1]?.resolve([thread("new")]);
    await settled();
    client.threadReads[0]?.resolve([thread("old")]);
    await settled();
    expect(bodies(store)).toEqual(["new"]);
  });

  it("reads again at the same cursor after a failure", async () => {
    const client = new HeldClient();
    const store = new ProjectThreads(client);
    void store.load("ada/drone", 1);
    client.threadReads[0]?.resolve([thread("one")]);
    await settled();

    void store.load("ada/drone", 2);
    client.threadReads[1]?.reject(offline);
    await settled();
    expect(store.error).toBe("offline");
    expect(bodies(store)).toEqual(["one"]);

    void store.load("ada/drone", 2);
    client.threadReads[2]?.resolve([thread("two")]);
    await settled();
    expect(store.error).toBeNull();
    expect(bodies(store)).toEqual(["two"]);
    void store.load("ada/drone", 2);
    expect(client.threadReads).toHaveLength(3);
  });

  it("recovers by itself, and gives up after a few tries", async () => {
    const client = new HeldClient();
    const store = new ProjectThreads(client);
    void store.load("ada/drone", 1);
    client.threadReads[0]?.reject(offline);
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
    client.threadReads[1]?.resolve([thread("one")]);
    await settled();
    expect([bodies(store), store.error]).toEqual([["one"], null]);

    void store.load("ada/drone", 2);
    for (let read = 2; read <= RETRY_DELAYS_MS.length + 2; read += 1) {
      client.threadReads[read]?.reject(offline);
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(client.threadReads).toHaveLength(RETRY_DELAYS_MS.length + 3);
  });

  it("does not lose a reply sent while the list was being read", async () => {
    const client = new HeldClient();
    const store = new ProjectThreads(client);
    void store.load("ada/drone", 1);
    client.threadReads[0]?.resolve([thread("hi")]);
    await settled();

    void store.load("ada/drone", 2);
    await store.reply(1, "a reply");
    client.threadReads[1]?.resolve([thread("hi")]);
    await settled();
    expect(bodies(store)).toEqual(["hi", "a reply"]);
    client.threadReads[2]?.resolve([thread("hi", "a reply", "and more")]);
    await settled();
    expect(bodies(store)).toEqual(["hi", "a reply", "and more"]);
  });
});
