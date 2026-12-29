import { describe, expect, it, vi } from "vitest";
import {
  parseThreadIconSize,
  THREAD_ICON_SIZE_STORAGE_KEY,
} from "./iconSizeSetting";

describe("thread icon size", () => {
  it("uses 20 diagram units for absent or invalid preferences", () => {
    for (const raw of [null, "", "invalid", "null", "false"]) {
      expect(parseThreadIconSize(raw)).toBe(20);
    }
  });

  it("keeps saved sizes and clamps them to the slider range", () => {
    expect(parseThreadIconSize("36")).toBe(36);
    expect(parseThreadIconSize('"24"')).toBe(24);
    expect(parseThreadIconSize("10")).toBe(16);
    expect(parseThreadIconSize("90")).toBe(72);
  });

  it("starts at the size a previous visit stored", async () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === THREAD_ICON_SIZE_STORAGE_KEY ? "72" : null,
      setItem: () => undefined,
    });
    vi.resetModules();
    const { getThreadIconSize } = await import("./iconSize.svelte");
    expect(getThreadIconSize()).toBe(72);
    vi.unstubAllGlobals();
    vi.resetModules();
  });
});
