import { describe, expect, it, vi } from "vitest";
import {
  getWarningLevel,
  parseWarningLevel,
  setWarningLevel,
  storedWarningLevel,
  warningLevelLabel,
} from "./WarningLevelState.svelte";

describe("WarningLevelState", () => {
  it("parses exactly the three known levels", () => {
    expect(parseWarningLevel("business")).toBe("business");
    expect(parseWarningLevel("architectural")).toBe("architectural");
    expect(parseWarningLevel("component")).toBe("component");
  });

  it("rejects anything else, including null", () => {
    expect(parseWarningLevel(null)).toBeNull();
    expect(parseWarningLevel("")).toBeNull();
    expect(parseWarningLevel("verbose")).toBeNull();
    // The compiler's own parser is case-insensitive, but the UI only ever
    // produces the canonical lowercase spellings — a stray casing in
    // localStorage is treated as corrupt rather than silently accepted.
    expect(parseWarningLevel("Business")).toBeNull();
  });

  it("labels every level for display, independent of the stored value", () => {
    expect(warningLevelLabel("business")).toBe("Business");
    expect(warningLevelLabel("architectural")).toBe("Architectural");
    expect(warningLevelLabel("component")).toBe("Component");
  });

  it("reads the stored level back, and falls back on a corrupt one", () => {
    expect(storedWarningLevel('"business"')).toBe("business");
    expect(storedWarningLevel("architectural")).toBe("architectural");
    expect(storedWarningLevel("{oops")).toBe("component");
    expect(storedWarningLevel('"verbose"')).toBe("component");
    expect(storedWarningLevel("3")).toBe("component");
    expect(storedWarningLevel(null)).toBe("component");
  });

  it("starts at the level a previous visit stored", async () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === "RHIZOME_WARNING_LEVEL" ? '"business"' : null,
      setItem: () => undefined,
    });
    vi.resetModules();
    const fresh = await import("./WarningLevelState.svelte");
    expect(fresh.getWarningLevel()).toBe("business");
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("defaults to the most detailed level", () => {
    expect(getWarningLevel()).toBe("component");
  });

  it("round-trips through the setter and ignores unknown values", () => {
    setWarningLevel("business");
    expect(getWarningLevel()).toBe("business");

    setWarningLevel("not-a-level");
    expect(getWarningLevel()).toBe("business");

    setWarningLevel("architectural");
    expect(getWarningLevel()).toBe("architectural");

    setWarningLevel("component");
    expect(getWarningLevel()).toBe("component");
  });
});
