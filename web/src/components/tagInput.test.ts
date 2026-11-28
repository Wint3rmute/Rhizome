import { describe, expect, it } from "vitest";
import { addTags, removeTag } from "./tagInput";

describe("addTags / removeTag", () => {
  it("adds a trimmed tag", () => {
    expect(addTags(["power"], " video ")).toEqual(["power", "video"]);
  });

  it("splits on commas and whitespace", () => {
    expect(addTags([], "power, video sensor")).toEqual([
      "power",
      "video",
      "sensor",
    ]);
  });

  it("ignores empty and duplicate input", () => {
    expect(addTags(["power"], "   ")).toEqual(["power"]);
    expect(addTags(["power"], ",")).toEqual(["power"]);
    expect(addTags(["power"], "power")).toEqual(["power"]);
    expect(addTags([], "a a")).toEqual(["a"]);
  });

  it("removes a tag", () => {
    expect(removeTag(["power", "video"], "power")).toEqual(["video"]);
  });
});
