import { describe, expect, it } from "vitest";
import { BROWSER_INSTANCE, detectInstance, isServerInstance } from "./instance";

function answer(status: number, body: string): Promise<Response> {
  return Promise.resolve(new Response(body, { status }));
}

describe("detectInstance", () => {
  it("reads the server's mode, features and login providers", async () => {
    const urls: string[] = [];
    const instance = await detectInstance((input) => {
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

  it("falls back to browser-only mode without a server's answer", async () => {
    // A static host's 404.
    await expect(
      detectInstance(() => answer(404, "not found")),
    ).resolves.toEqual(BROWSER_INSTANCE);
    // The dev server answers every path with the app's HTML.
    await expect(
      detectInstance(() => answer(200, "<!doctype html><html></html>")),
    ).resolves.toEqual(BROWSER_INSTANCE);
    // JSON that is not the server's.
    await expect(
      detectInstance(() => answer(200, JSON.stringify({ mode: "cloud" }))),
    ).resolves.toEqual(BROWSER_INSTANCE);
    // No network at all.
    await expect(
      detectInstance(() => Promise.reject(new TypeError("offline"))),
    ).resolves.toEqual(BROWSER_INSTANCE);
    expect(isServerInstance(BROWSER_INSTANCE)).toBe(false);
    expect(isServerInstance(null)).toBe(false);
  });

  it("tolerates missing or malformed lists", async () => {
    const instance = await detectInstance(() =>
      answer(200, JSON.stringify({ mode: "database", features: "nope" })),
    );
    expect(instance).toEqual({
      mode: "database",
      features: [],
      loginProviders: [],
    });
  });
});
