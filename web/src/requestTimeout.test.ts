import { describe, expect, it } from "vitest";
import type { FetchLike } from "./netActivity";
import { withTimeout } from "./requestTimeout";

/** A server that accepts the request and never answers. */
const hanging: FetchLike = (_, init) =>
  new Promise((_resolve, reject) => {
    const signal = init?.signal;
    const abort = () => {
      reject(signal?.reason as Error);
    };
    if (signal?.aborted === true) abort();
    else signal?.addEventListener("abort", abort);
  });

describe("withTimeout", () => {
  it("passes an answer through", async () => {
    const answer = new Response("ok");
    const request = withTimeout(() => Promise.resolve(answer));
    await expect(request("/x")).resolves.toBe(answer);
  });

  it("fails a hanging request like a dropped connection", async () => {
    await expect(withTimeout(hanging, 5)("/x")).rejects.toBeInstanceOf(
      TypeError,
    );
  });

  it("leaves other failures and the caller's own abort alone", async () => {
    const failure = new Error("boom");
    await expect(withTimeout(() => Promise.reject(failure))("/x")).rejects.toBe(
      failure,
    );
    await expect(
      withTimeout(hanging)("/x", { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
