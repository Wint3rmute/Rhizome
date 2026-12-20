import { describe, expect, it } from "vitest";
import { paletteScopeForPath } from "./paletteScope";

describe("paletteScopeForPath", () => {
  it("offers only diagrams on the pages that draw them", () => {
    // Modeling is "which diagram?", so on that page a
    // file row would be a row that opens text where the user wanted a
    // canvas.
    expect(paletteScopeForPath("/projects/local/p/modeling")).toEqual({
      files: "views",
      inventory: false,
    });
    expect(paletteScopeForPath("/projects/local/p/modeling/main.hcl")).toEqual({
      files: "views",
      inventory: false,
    });
  });

  it("offers every file on Code, and no inventory section", () => {
    expect(paletteScopeForPath("/projects/local/p/code")).toEqual({
      files: "all",
      inventory: false,
    });
  });

  it("offers the definitions but no files on Inventory", () => {
    // Inventory is a page about entities, and both of its answers — the pages
    // and the model's own definitions — are in the list already. A file row
    // there is a third thing to search that the page is not about, and it
    // sends the user off to the editor to get it.
    expect(paletteScopeForPath("/projects/local/p/inventory")).toEqual({
      files: "none",
      inventory: true,
    });
    expect(paletteScopeForPath("/projects/local/p/inventory/battery")).toEqual({
      files: "none",
      inventory: true,
    });
  });

  it("offers only the Flow files on Flows", () => {
    expect(paletteScopeForPath("/projects/local/p/flows/drone/play")).toEqual({
      files: "flows",
      inventory: false,
    });
  });

  it("falls back to every file on pages that are about neither", () => {
    expect(paletteScopeForPath("/projects/local/p/overview")).toEqual({
      files: "all",
      inventory: false,
    });
    expect(paletteScopeForPath("/projects")).toEqual({
      files: "all",
      inventory: false,
    });
    expect(paletteScopeForPath("/")).toEqual({
      files: "all",
      inventory: false,
    });
  });

  it("never offers the inventory section outside the inventory page", () => {
    for (const path of [
      "/projects/local/p/code",
      "/projects/local/p/modeling",
      "/projects/local/p/overview",
      "/projects/local/p/embed/main.hcl",
      "/",
    ]) {
      expect(
        paletteScopeForPath(path).inventory,
        `${path} must not offer inventory rows`,
      ).toBe(false);
    }
  });

  it("does not mistake a project id for a subpage", () => {
    // A project is addressed by the slug of its name, so
    // `/projects/local/explore` is a project called "explore" — with no
    // subpage at all.
    expect(paletteScopeForPath("/projects/local/explore")).toEqual({
      files: "all",
      inventory: false,
    });
    expect(paletteScopeForPath("/projects/local/inventory")).toEqual({
      files: "all",
      inventory: false,
    });
    expect(paletteScopeForPath("/projects/local/p/inventory/explore")).toEqual({
      files: "none",
      inventory: true,
    });
  });
});
