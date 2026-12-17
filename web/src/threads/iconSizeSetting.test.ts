import { describe, expect, it } from "vitest";
import { parseThreadIconSize } from "./iconSizeSetting";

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
});
