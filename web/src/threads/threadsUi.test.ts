import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setAccount } from "../account/accountState.svelte";
import { fakeAccount } from "../testing/fakeAccountServer";
import { fakeThreadsServer } from "../testing/fakeThreadsServer";
import { ProjectThreads } from "./projectThreads.svelte";
import { ThreadsClient } from "./threads";
import { NEW_THREAD, type NewThread, ThreadsUi } from "./threadsUi.svelte";

const at = (x: number) => ({ at: { x, y: 0 }, node: null, connection: null });

async function open(): Promise<ThreadsUi> {
  const { fetch } = fakeThreadsServer({ threads: [] });
  const store = new ProjectThreads(
    new ThreadsClient({ fetch, headers: () => ({}) }),
  );
  await store.load("ada/drone");
  return new ThreadsUi(store);
}

function written(ui: ThreadsUi, view = "main"): NewThread {
  const thread = ui.newThread(view);
  if (!thread) throw new Error("no new thread");
  return thread;
}

describe("a new thread", () => {
  beforeEach(() => {
    setAccount(fakeAccount("ada"));
  });
  afterEach(() => {
    setAccount(null);
  });

  it("opens on its own view, with hidden pins shown again", async () => {
    const ui = await open();
    ui.hidePins();
    ui.place(at(1), "drone", "main");
    expect(ui).toMatchObject({ visible: true, previewId: NEW_THREAD });
    expect(written(ui).thread.comments).toEqual([]);
    expect(ui.newThread("power")).toBeNull();
  });

  it("goes when closed empty and stays with text", async () => {
    const ui = await open();
    ui.place(at(1), "drone", "main");
    written(ui).draft.text = "Enough?";
    written(ui).closed();
    expect(written(ui).draft.text).toBe("Enough?");
    written(ui).draft.text = " ";
    written(ui).closed();
    expect(ui.newThread("main")).toBeNull();
  });

  it("moves with its text when placed again", async () => {
    const ui = await open();
    ui.place(at(1), "drone", "main");
    written(ui).draft.text = "Enough?";
    ui.place(at(2), "drone", "power");
    expect(ui.newThread("main")).toBeNull();
    expect(written(ui, "power")).toMatchObject({
      thread: { anchor: { x: 2 } },
      draft: { text: "Enough?" },
    });
  });

  it("becomes the started thread and keeps what was written since", async () => {
    const ui = await open();
    ui.place(at(1), "drone", "main");
    const { draft, start } = written(ui);
    draft.text = "Enough?";
    const sent = draft.submit(start);
    draft.text = "One more";
    // On its way: closing or placing again must not lose or move it.
    written(ui).closed();
    ui.place(at(2), "drone", "main");
    expect(written(ui).thread.anchor.x).toBe(1);
    expect(await sent).toBe(true);
    expect(ui.newThread("main")).toBeNull();
    const [thread] = ui.store.threads;
    expect(ui.startedId).toBe(thread?.id);
    expect(ui.store.draft(thread?.id ?? NaN).text).toBe("One more");
  });
});
