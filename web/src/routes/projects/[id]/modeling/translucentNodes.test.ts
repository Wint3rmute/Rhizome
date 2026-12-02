import { describe, expect, it } from "vitest";
import {
  TRANSLUCENT_NODE_OPACITY,
  TRANSLUCENT_TRANSITION_MS,
  translucentNodeIds,
} from "./translucentNodes";

describe("translucentNodeIds", () => {
  it("names the half-transparent drag look", () => {
    expect(TRANSLUCENT_NODE_OPACITY).toBe(0.5);
    expect(TRANSLUCENT_TRANSITION_MS).toBe(200);
  });

  it("fades the whole dragged selection, so the canvas behind stays readable", () => {
    expect(
      translucentNodeIds({
        type: "dragging",
        startPositions: { 0: { x: 1, y: 2 }, 3: { x: 4, y: 5 } },
      }),
    ).toEqual(new Set([0, 3]));
  });

  it("fades nothing on an annotation-only drag (notes are out of scope)", () => {
    expect(
      translucentNodeIds({ type: "dragging", startPositions: {} }),
    ).toEqual(new Set());
  });

  it("fades the whole resized selection", () => {
    expect(
      translucentNodeIds({
        type: "resizing",
        startBoxes: { 1: {}, 2: {} },
      }),
    ).toEqual(new Set([1, 2]));
  });

  it("fades nothing on an annotation resize", () => {
    expect(
      translucentNodeIds({
        type: "resizing",
        startBoxes: {},
        annotationResize: { index: 0, startScale: 1 },
      }),
    ).toEqual(new Set());
  });

  it("fades nothing outside a move/resize gesture", () => {
    for (const interaction of [
      { type: "idle" },
      { type: "panning", lastX: 0, lastY: 0 },
      { type: "marquee", startX: 0, startY: 0, x: 1, y: 1 },
      { type: "connecting" },
      { type: "port-dragging", componentIndex: 0, portLabel: "p" },
    ] as const) {
      expect(translucentNodeIds(interaction)).toEqual(new Set());
    }
  });
});
