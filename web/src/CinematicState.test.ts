import { beforeEach, describe, expect, it } from "vitest";
import {
  getCinematicEnabled,
  setCinematicEnabled,
  toggleCinematic,
} from "./CinematicState.svelte";

describe("CinematicState", () => {
  beforeEach(() => {
    setCinematicEnabled(false);
  });

  it("starts off and toggles", () => {
    expect(getCinematicEnabled()).toBe(false);
    toggleCinematic();
    expect(getCinematicEnabled()).toBe(true);
    toggleCinematic();
    expect(getCinematicEnabled()).toBe(false);
  });
});
