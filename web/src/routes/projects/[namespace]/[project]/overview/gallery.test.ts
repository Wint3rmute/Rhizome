import { describe, expect, it } from "vitest";
import { galleryAutoplays, stepGallery } from "./gallery";

describe("stepGallery", () => {
  it("moves forward and wraps past the last view", () => {
    expect(stepGallery(0, 1, 3)).toBe(1);
    expect(stepGallery(2, 1, 3)).toBe(0);
  });

  it("moves back and wraps before the first view", () => {
    expect(stepGallery(1, -1, 3)).toBe(0);
    expect(stepGallery(0, -1, 3)).toBe(2);
  });

  it("stays at 0 when there is nothing to show", () => {
    expect(stepGallery(0, 1, 0)).toBe(0);
    expect(stepGallery(4, -1, 0)).toBe(0);
  });
});

describe("galleryAutoplays", () => {
  const base = {
    playing: true,
    paused: false,
    reducedMotion: false,
    count: 3,
  };

  it("cycles while playing with more than one view", () => {
    expect(galleryAutoplays(base)).toBe(true);
  });

  it("holds when the user stopped it", () => {
    expect(galleryAutoplays({ ...base, playing: false })).toBe(false);
  });

  it("holds while the pointer or focus is inside the gallery", () => {
    expect(galleryAutoplays({ ...base, paused: true })).toBe(false);
  });

  it("never cycles on its own under reduced motion", () => {
    expect(galleryAutoplays({ ...base, reducedMotion: true })).toBe(false);
  });

  it("has nothing to cycle with a single view", () => {
    expect(galleryAutoplays({ ...base, count: 1 })).toBe(false);
  });
});
