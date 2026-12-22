import { describe, expect, it, vi } from "vitest";
import {
  BROWSER_INSTANCE,
  detectInstance,
  isServerInstance,
  ServerUnreachableError,
} from "./instance";

function answer(status: number, body: string): Promise<Response> {
  return Promise.resolve(new Response(body, { status }));
}

describe("detectInstance", () => {
  it("reads the server's mode, features and login providers", async () => {
    const urls: string[] = [];
    const instance = await detectInstance("server", (input) => {
      urls.push(input instanceof Request ? input.url : input.toString());
      return answer(
        200,
        JSON.stringify({ mode: "folder", features: [], loginProviders: [] }),
      );
    });
    expect(urls).toEqual(["/api/instance"]);
    expect(instance).toEqual({
      mode: "folder",
      features: [],
      loginProviders: [],
    });
    expect(isServerInstance(instance)).toBe(true);
  });

  it("never asks for a server in a browser-only build", async () => {
    let asked = 0;
    const instance = await detectInstance("none", () => {
      asked += 1;
      return answer(200, JSON.stringify({ mode: "database" }));
    });
    expect(instance).toEqual(BROWSER_INSTANCE);
    expect(asked).toBe(0);
    expect(isServerInstance(BROWSER_INSTANCE)).toBe(false);
    expect(isServerInstance(null)).toBe(false);
  });

  it.each([
    ["a proxy without its server", () => answer(502, "bad gateway")],
    ["the app's own HTML", () => answer(200, "<!doctype html><html></html>")],
    [
      "JSON that is not the server's",
      () => answer(200, JSON.stringify({ mode: "cloud" })),
    ],
    ["no network", () => Promise.reject(new TypeError("offline"))],
  ])("reports the server unreachable on %s", async (_, fetchImpl) => {
    await expect(detectInstance("server", fetchImpl)).rejects.toBeInstanceOf(
      ServerUnreachableError,
    );
  });

  it("gives up on a server that accepts the request and hangs", async () => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(AbortSignal.abort());
    try {
      await expect(
        detectInstance("server", (_, init) => {
          init?.signal?.throwIfAborted();
          return new Promise(() => undefined);
        }),
      ).rejects.toBeInstanceOf(ServerUnreachableError);
      expect(timeout).toHaveBeenCalledOnce();
    } finally {
      timeout.mockRestore();
    }
  });

  it("tolerates missing or malformed lists", async () => {
    const instance = await detectInstance("server", () =>
      answer(200, JSON.stringify({ mode: "database", features: "nope" })),
    );
    expect(instance).toEqual({
      mode: "database",
      features: [],
      loginProviders: [],
    });
  });
});
