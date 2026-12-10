import { describe, expect, it } from "vitest";
import {
  clampFitZoom,
  clampZoom,
  FIT_MAX_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
} from "./zoom";

describe("zoom limits", () => {
  it("lets the camera zoom closer than a fit-to-view does", () => {
    expect(MAX_ZOOM).toBeGreaterThan(FIT_MAX_ZOOM);
  });

  it("clamps camera zoom to [MIN_ZOOM, MAX_ZOOM]", () => {
    expect(clampZoom(MAX_ZOOM * 2)).toBe(MAX_ZOOM);
    expect(clampZoom(MIN_ZOOM / 2)).toBe(MIN_ZOOM);
    expect(clampZoom(1)).toBe(1);
  });

  it("caps fit-to-view zoom at FIT_MAX_ZOOM", () => {
    expect(clampFitZoom(MAX_ZOOM)).toBe(FIT_MAX_ZOOM);
    expect(clampFitZoom(MIN_ZOOM / 2)).toBe(MIN_ZOOM);
  });
});
