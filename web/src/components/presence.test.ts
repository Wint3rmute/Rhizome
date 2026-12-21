import { describe, expect, it } from "vitest";
import { avatarColor, initials, viewerTitle } from "./presence";

describe("presence helpers", () => {
  it("makes initials from first and last names", () => {
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("Grace Brewster Hopper")).toBe("GH");
    expect(initials("bob")).toBe("BO");
    expect(initials("  ")).toBe("?");
  });

  it("gives a name the same colour every time", () => {
    expect(avatarColor("Ada")).toBe(avatarColor("Ada"));
    expect(avatarColor("Ada")).toMatch(/^bg-/);
  });

  it("says who, where and what in the tooltip", () => {
    const base = {
      name: "Ada",
      guest: false,
      view: null,
      hidden: false,
      holding: false,
    };
    expect(viewerTitle(base)).toBe("Ada · Viewing");
    expect(
      viewerTitle({
        ...base,
        guest: true,
        view: "Code › main.hcl",
        holding: true,
      }),
    ).toBe("Ada (guest) · Code › main.hcl · editing");
    expect(viewerTitle({ ...base, hidden: true })).toBe("Ada · Viewing · away");
  });
});
