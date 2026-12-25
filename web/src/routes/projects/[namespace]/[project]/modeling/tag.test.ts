import { describe, expect, it } from "vitest";
import { captionWidth, shorten, tagWidth } from "./tag";

describe("tagWidth", () => {
  it("adds the padding to the name", () => {
    expect(tagWidth("cable")).toBeCloseTo(5 * 5.4 + 8);
  });
});

describe("captionWidth", () => {
  it("puts the same space between icons and words", () => {
    expect(captionWidth([])).toBe(0);
    expect(captionWidth([{ icon: "leaf" }])).toBe(10);
    expect(
      captionWidth([{ icon: "leaf" }, { text: "fiber", mono: true }]),
    ).toBeCloseTo(10 + 3 + 5 * 5.4);
    expect(
      captionWidth([{ icon: "link-2" }, { icon: "x", text: "Off route" }]),
    ).toBeCloseTo(10 + 3 + 10 + 3 + 9 * 4.6);
  });
});

describe("shorten", () => {
  it("leaves a name that fits and marks one that does not", () => {
    expect(shorten("cable", 27)).toBe("cable");
    expect(shorten("cable-in-the-wall", 54)).toBe("cable-in-…");
  });

  it("counts the letters of a larger text", () => {
    expect(shorten("thinkcentre", 80, 13)).toBe("thinkcent…");
  });

  it("can keep the end, where a nested port has its name", () => {
    expect(shorten("caddy/admin/http", 54, 9, "end")).toBe("…dmin/http");
  });
});
