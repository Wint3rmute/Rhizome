import { describe, expect, it } from "vitest";
import { captionWidth, tagWidth } from "./tag";

describe("tagWidth", () => {
  it("adds the padding to the name", () => {
    expect(tagWidth("cable")).toBeCloseTo(5 * 5.4 + 8);
  });
});

describe("captionWidth", () => {
  it("puts the same space between icons and words", () => {
    expect(captionWidth([])).toBe(0);
    const leaf = { icon: "leaf", mono: false };
    expect(captionWidth([leaf])).toBe(10);
    expect(captionWidth([leaf, { text: "fiber", mono: true }])).toBeCloseTo(
      10 + 3 + 5 * 5.4,
    );
    expect(
      captionWidth([leaf, { icon: "x", text: "Off route", mono: false }]),
    ).toBeCloseTo(10 + 3 + 10 + 3 + 9 * 4.6);
  });
});
