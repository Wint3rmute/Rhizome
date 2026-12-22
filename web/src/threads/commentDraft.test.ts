import { describe, expect, it, vi } from "vitest";
import { CommentDraft } from "./commentDraft.svelte";

/** A send that waits for the test to answer it. */
function pending() {
  const answer = Promise.withResolvers<undefined>();
  return { send: vi.fn(() => answer.promise), ...answer };
}

describe("CommentDraft", () => {
  it("sends one comment at a time and keeps what is written meanwhile", async () => {
    const draft = new CommentDraft(" first ");
    const { send, resolve } = pending();
    const sent = draft.submit(send);
    expect(draft).toMatchObject({ text: "", sending: "first" });
    draft.text = "second";
    expect(await draft.submit(send)).toBe(false);
    resolve(undefined);
    expect(await sent).toBe(true);
    expect(send.mock.calls).toEqual([["first"]]);
    expect(draft).toMatchObject({ text: "second", sending: null });
  });

  it("gives a failed comment back, before anything newer", async () => {
    const draft = new CommentDraft("first");
    const failing = () => Promise.reject(new Error("offline"));
    expect(await draft.submit(failing)).toBe(false);
    expect(draft).toMatchObject({ text: "first", failure: "offline" });

    const { send, reject } = pending();
    const sent = draft.submit(send);
    expect(draft.failure).toBeNull();
    draft.text = "second";
    reject(new Error("offline"));
    expect(await sent).toBe(false);
    expect(draft.text).toBe("first\n\nsecond");
  });

  it("does not send an empty comment", async () => {
    const { send } = pending();
    expect(await new CommentDraft("  ").submit(send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});
