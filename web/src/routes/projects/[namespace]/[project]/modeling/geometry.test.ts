import { describe, expect, it } from "vitest";
import {
  type Box,
  boxCenter,
  boxContains,
  clampWithin,
  computeDirectionalHandles,
  computeLcaScope,
  computeResizedBox,
  computeResizeHandles,
  type DraggedEnd,
  depthOf,
  dragConnection,
  findConnectTarget,
  findReparentTarget,
  MIN_ANNOTATION_SCALE,
  nearestPortSpot,
  normalizeAnnotationScale,
  rebasePortSpots,
  snapPortSpot,
  surroundingBox,
  expandBox,
  unionBox,
} from "./geometry";

describe("normalizeAnnotationScale", () => {
  it("leaves clean scales untouched", () => {
    expect(normalizeAnnotationScale(1)).toBe(1);
    expect(normalizeAnnotationScale(2)).toBe(2);
    expect(normalizeAnnotationScale(0.5)).toBe(MIN_ANNOTATION_SCALE);
  });

  it("rounds float dust from fractional-zoom drags to 2 decimals", () => {
    expect(normalizeAnnotationScale(1.3333333333)).toBe(1.33);
    expect(normalizeAnnotationScale(1.237)).toBe(1.24);
    expect(normalizeAnnotationScale(0.125)).toBe(0.5);
  });

  it("floors anything below the minimum at 0.5", () => {
    expect(normalizeAnnotationScale(0.1)).toBe(0.5);
    expect(normalizeAnnotationScale(-3)).toBe(0.5);
    expect(normalizeAnnotationScale(0.499)).toBe(0.5);
  });

  it("caps anything above the maximum at 100", () => {
    expect(normalizeAnnotationScale(100)).toBe(100);
    expect(normalizeAnnotationScale(250)).toBe(100);
    expect(normalizeAnnotationScale(100.006)).toBe(100);
  });
});

describe("boxCenter", () => {
  it("returns the midpoint of a box", () => {
    const box: Box = { x: 10, y: 20, width: 100, height: 50 };
    expect(boxCenter(box)).toEqual({ x: 60, y: 45 });
  });

  it("handles a zero-sized box (its own top-left corner)", () => {
    const box: Box = { x: 5, y: 5, width: 0, height: 0 };
    expect(boxCenter(box)).toEqual({ x: 5, y: 5 });
  });
});

describe("boxContains", () => {
  const outer: Box = { x: 0, y: 0, width: 100, height: 100 };

  it("is true when inner is fully inside outer", () => {
    const inner: Box = { x: 10, y: 10, width: 20, height: 20 };
    expect(boxContains(outer, inner)).toBe(true);
  });

  it("is true when inner exactly matches outer's bounds (edge-touching)", () => {
    expect(boxContains(outer, outer)).toBe(true);
  });

  it("is false when inner only partially overlaps outer", () => {
    const inner: Box = { x: 90, y: 90, width: 20, height: 20 };
    expect(boxContains(outer, inner)).toBe(false);
  });

  it("is false when inner is entirely outside outer", () => {
    const inner: Box = { x: 200, y: 200, width: 10, height: 10 };
    expect(boxContains(outer, inner)).toBe(false);
  });
});

describe("clampWithin", () => {
  const parent: Box = { x: 0, y: 0, width: 200, height: 200 };
  const margin = 10;

  it("leaves a child unchanged when it already fits", () => {
    const child: Box = { x: 20, y: 20, width: 50, height: 50 };
    expect(clampWithin(child, parent, margin)).toEqual(child);
  });

  it("repositions a child that's too far past the left/top edge", () => {
    const child: Box = { x: -50, y: -50, width: 50, height: 50 };
    expect(clampWithin(child, parent, margin)).toEqual({
      x: 10,
      y: 10,
      width: 50,
      height: 50,
    });
  });

  it("repositions a child that's too far past the right/bottom edge", () => {
    const child: Box = { x: 500, y: 500, width: 50, height: 50 };
    expect(clampWithin(child, parent, margin)).toEqual({
      x: 140, // 200 - margin(10) - width(50)
      y: 140,
      width: 50,
      height: 50,
    });
  });

  it("shrinks a child too large to fit within the margin-inset area", () => {
    const child: Box = { x: 0, y: 0, width: 1000, height: 1000 };
    expect(clampWithin(child, parent, margin)).toEqual({
      x: 10,
      y: 10,
      width: 180, // parent.width - margin * 2
      height: 180,
    });
  });

  it("reserves extra space at the top when topMargin is given", () => {
    const child: Box = { x: 20, y: 5, width: 50, height: 50 };
    const topMargin = 30;
    expect(clampWithin(child, parent, margin, topMargin)).toEqual({
      x: 20,
      y: 30, // pushed down past topMargin, not just margin
      width: 50,
      height: 50,
    });
  });

  it("shrinks height (not just repositions) when topMargin leaves no room", () => {
    const child: Box = { x: 20, y: 20, width: 50, height: 185 };
    const topMargin = 30;
    expect(clampWithin(child, parent, margin, topMargin)).toEqual({
      x: 20,
      y: 30,
      width: 50,
      height: 160, // parent.height(200) - margin(10) - topMargin(30)
    });
  });

  it("defaults topMargin to margin, matching the old symmetric behavior", () => {
    const child: Box = { x: -50, y: -50, width: 50, height: 50 };
    expect(clampWithin(child, parent, margin)).toEqual(
      clampWithin(child, parent, margin, margin),
    );
  });
});

describe("unionBox", () => {
  it("returns the same box for a single box", () => {
    const box: Box = { x: 10, y: 10, width: 50, height: 50 };
    expect(unionBox([box])).toEqual(box);
  });

  it("returns the bounding box of multiple scattered boxes", () => {
    const a: Box = { x: 0, y: 0, width: 10, height: 10 };
    const b: Box = { x: 100, y: -20, width: 10, height: 10 };
    const c: Box = { x: 50, y: 50, width: 20, height: 5 };
    expect(unionBox([a, b, c])).toEqual({
      x: 0,
      y: -20,
      width: 110, // rightmost edge (b: 100+10) minus leftmost (0)
      height: 75, // bottommost edge (c: 50+5=55) minus topmost (-20)
    });
  });

  it("throws instead of silently returning Infinity/NaN geometry for an empty array", () => {
    expect(() => unionBox([])).toThrow();
  });
});

describe("expandBox", () => {
  it("expands symmetrically when only margin is given", () => {
    const box: Box = { x: 100, y: 100, width: 50, height: 50 };
    expect(expandBox(box, 10)).toEqual({
      x: 90,
      y: 90,
      width: 70,
      height: 70,
    });
  });

  it("reserves extra space at the top when topMargin is given", () => {
    const box: Box = { x: 100, y: 100, width: 50, height: 50 };
    expect(expandBox(box, 10, 28)).toEqual({
      x: 90,
      y: 72, // 100 - topMargin(28)
      width: 70, // 50 + margin * 2
      height: 88, // 50 + margin(10) + topMargin(28)
    });
  });

  it("defaults topMargin to margin, matching clampWithin symmetry", () => {
    const box: Box = { x: 0, y: 0, width: 20, height: 20 };
    expect(expandBox(box, 10)).toEqual(expandBox(box, 10, 10));
  });
});

describe("surroundingBox", () => {
  it("surrounds a single child with padding", () => {
    const child: Box = { x: 100, y: 100, width: 80, height: 60 };
    expect(surroundingBox([child], 10, 28)).toEqual({
      x: 90,
      y: 72,
      width: 100,
      height: 98,
    });
  });

  it("surrounds scattered descendants with one union plus padding", () => {
    const a: Box = { x: 100, y: 900, width: 100, height: 100 };
    const b: Box = { x: 300, y: 900, width: 100, height: 100 };
    const c: Box = { x: 500, y: 900, width: 200, height: 100 };
    // union is x:100 y:900 w:600 h:100, then pad by 10 / 28
    expect(surroundingBox([a, b, c], 10, 28)).toEqual({
      x: 90,
      y: 872,
      width: 620,
      height: 138,
    });
  });

  it("throws for an empty array like unionBox does", () => {
    expect(() => surroundingBox([], 10, 28)).toThrow();
  });
});

describe("depthOf", () => {
  // A small parent chain for testing: 0 and 3 are roots; 1's parent is 0;
  // 2's parent is 1.
  const parents: Record<number, number | undefined> = {
    0: undefined,
    1: 0,
    2: 1,
    3: undefined,
  };
  const parentOf = (index: number) => parents[index];

  it("is 0 for a component with no parent", () => {
    expect(depthOf(0, parentOf)).toBe(0);
    expect(depthOf(3, parentOf)).toBe(0);
  });

  it("counts hops up the parent chain", () => {
    expect(depthOf(1, parentOf)).toBe(1);
    expect(depthOf(2, parentOf)).toBe(2);
  });
});

describe("findReparentTarget", () => {
  const containerA: Box = { x: 0, y: 0, width: 300, height: 300 };
  const containerB: Box = { x: 50, y: 50, width: 200, height: 200 }; // inside containerA
  const candidates = [
    { index: 0, box: containerA, depth: 0 },
    { index: 1, box: containerB, depth: 1 },
  ];

  it("finds deepest container enclosing the center of the dragged node", () => {
    const dragged: Box = { x: 60, y: 60, width: 50, height: 50 }; // center at (85, 85)
    expect(findReparentTarget(dragged, candidates)).toBe(1);
  });

  it("finds outer container when outside the inner container", () => {
    const dragged: Box = { x: 10, y: 10, width: 30, height: 30 }; // center at (25, 25)
    expect(findReparentTarget(dragged, candidates)).toBe(0);
  });

  it("returns null when center is outside all containers", () => {
    const dragged: Box = { x: 400, y: 400, width: 50, height: 50 };
    expect(findReparentTarget(dragged, candidates)).toBeNull();
  });
});

describe("computeResizedBox", () => {
  const start: Box = { x: 100, y: 100, width: 120, height: 80 };

  it("resizes from the right edge", () => {
    const res = computeResizedBox(start, "right", 30, 0);
    expect(res).toEqual({ x: 100, y: 100, width: 150, height: 80 });
  });

  it("resizes from the bottom edge", () => {
    const res = computeResizedBox(start, "bottom", 0, 40);
    expect(res).toEqual({ x: 100, y: 100, width: 120, height: 120 });
  });

  it("resizes from the left edge and shifts x", () => {
    const res = computeResizedBox(start, "left", -20, 0);
    expect(res).toEqual({ x: 80, y: 100, width: 140, height: 80 });
  });

  it("resizes from the top edge and shifts y", () => {
    const res = computeResizedBox(start, "top", 0, -20);
    expect(res).toEqual({ x: 100, y: 80, width: 120, height: 100 });
  });

  it("resizes from top-left corner", () => {
    const res = computeResizedBox(start, "top-left", 10, 10);
    expect(res).toEqual({ x: 110, y: 110, width: 110, height: 70 });
  });

  it("resizes from bottom-right corner", () => {
    const res = computeResizedBox(start, "bottom-right", 20, 20);
    expect(res).toEqual({ x: 100, y: 100, width: 140, height: 100 });
  });

  it("clamps minimum size when shrinking from right or bottom", () => {
    const res = computeResizedBox(start, "bottom-right", -200, -200, 40);
    expect(res).toEqual({ x: 100, y: 100, width: 40, height: 40 });
  });

  it("clamps minimum size and anchors opposite edge when shrinking from left or top", () => {
    const res = computeResizedBox(start, "top-left", 200, 200, 40);
    // start x=100, width=120 -> right edge is 220. Minimum width 40 -> x must be 180
    // start y=100, height=80 -> bottom edge is 180. Minimum height 40 -> y must be 140
    expect(res).toEqual({ x: 180, y: 140, width: 40, height: 40 });
  });
});

describe("computeResizeHandles", () => {
  it("returns all 8 handles, edges before corners", () => {
    expect(computeResizeHandles(120, 80, 10, 6).map((h) => h.handle)).toEqual([
      "top",
      "bottom",
      "left",
      "right",
      "top-left",
      "top-right",
      "bottom-left",
      "bottom-right",
    ]);
  });

  it("centers edge strips on the border and insets them past the corners", () => {
    const handles = computeResizeHandles(120, 80, 10, 6);
    expect(handles.find((h) => h.handle === "top")).toEqual({
      handle: "top",
      cursor: "ns-resize",
      x: 10,
      y: -3,
      width: 100,
      height: 6,
    });
    expect(handles.find((h) => h.handle === "left")).toEqual({
      handle: "left",
      cursor: "ew-resize",
      x: -3,
      y: 10,
      width: 6,
      height: 60,
    });
  });

  it("straddles the corners and picks the diagonal cursor", () => {
    const handles = computeResizeHandles(120, 80, 10, 6);
    expect(handles.find((h) => h.handle === "top-left")).toEqual({
      handle: "top-left",
      cursor: "nwse-resize",
      x: -5,
      y: -5,
      width: 10,
      height: 10,
    });
    expect(handles.find((h) => h.handle === "bottom-right")).toEqual({
      handle: "bottom-right",
      cursor: "nwse-resize",
      x: 115,
      y: 75,
      width: 10,
      height: 10,
    });
    expect(handles.find((h) => h.handle === "top-right")?.cursor).toBe(
      "nesw-resize",
    );
    expect(handles.find((h) => h.handle === "bottom-left")?.cursor).toBe(
      "nesw-resize",
    );
  });

  it("keeps edge strips at least 1 unit long on a degenerate node", () => {
    const handles = computeResizeHandles(10, 10, 10, 6);
    expect(handles.find((h) => h.handle === "top")?.width).toBe(1);
    expect(handles.find((h) => h.handle === "left")?.height).toBe(1);
  });
});

describe("computeDirectionalHandles", () => {
  it("computes 4 border midpoint handles for a node box", () => {
    const handles = computeDirectionalHandles(120, 80);
    expect(handles).toHaveLength(4);
    expect(handles.find((h) => h.side === "top")).toEqual({
      side: "top",
      x: 60,
      y: 0,
    });
    expect(handles.find((h) => h.side === "right")).toEqual({
      side: "right",
      x: 120,
      y: 40,
    });
    expect(handles.find((h) => h.side === "bottom")).toEqual({
      side: "bottom",
      x: 60,
      y: 80,
    });
    expect(handles.find((h) => h.side === "left")).toEqual({
      side: "left",
      x: 0,
      y: 40,
    });
  });
});

describe("nearestPortSpot", () => {
  it("projects onto the nearest side with a corner inset", () => {
    expect(nearestPortSpot(100, 60, -5, 30)).toMatchObject({
      side: "left",
      offset: 0.5,
    });
    expect(nearestPortSpot(100, 60, 50, 70)).toMatchObject({ side: "bottom" });
    // Corners never sit exactly on the edge: the inset clamps the offset.
    expect(nearestPortSpot(100, 60, 0, 0).offset).toBeGreaterThan(0);
    expect(nearestPortSpot(100, 60, 100, 60).offset).toBeLessThan(1);
  });
});

describe("rebasePortSpots", () => {
  const start: Box = { x: 100, y: 100, width: 200, height: 100 };

  it("keeps top/bottom ports at their world x when the right edge moves", () => {
    // Port at world x = 100 + 0.25 * 200 = 150.
    const out = rebasePortSpots(
      start,
      { ...start, width: 400 },
      { a: { side: "top", offset: 0.25 }, b: { side: "bottom", offset: 0.5 } },
    );
    expect(out.a).toEqual({ side: "top", offset: 50 / 400 });
    expect(out.b).toEqual({ side: "bottom", offset: 100 / 400 });
  });

  it("keeps top ports at their world x when the left edge moves", () => {
    // Left edge moves from 100 to 50; port stays at world x = 150.
    const out = rebasePortSpots(
      start,
      { x: 50, y: 100, width: 250, height: 100 },
      { a: { side: "top", offset: 0.25 } },
    );
    expect(out.a).toEqual({ side: "top", offset: 100 / 250 });
  });

  it("moves ports on a dragged side along with that side", () => {
    // Right-side port keeps its world y (offset unchanged) while the side
    // itself follows the new right edge.
    const out = rebasePortSpots(
      start,
      { ...start, width: 300 },
      { a: { side: "right", offset: 0.3 } },
    );
    expect(out.a).toEqual({ side: "right", offset: 0.3 });
  });

  it("keeps left/right ports at their world y when the height changes", () => {
    // Port at world y = 100 + 0.5 * 100 = 150; box grows to 200 tall.
    const out = rebasePortSpots(
      start,
      { ...start, height: 200 },
      { a: { side: "left", offset: 0.5 } },
    );
    expect(out.a).toEqual({ side: "left", offset: 0.25 });
  });

  it("clamps a port the shrinking side passed to the corner inset", () => {
    // Port at world x = 280; box shrinks to x 100..200.
    const out = rebasePortSpots(
      start,
      { ...start, width: 100 },
      { a: { side: "top", offset: 0.9 } },
    );
    expect(out.a?.side).toBe("top");
    expect(out.a?.offset).toBeCloseTo(0.92);
  });

  it("keeps a grid-snapped port on the grid", () => {
    const out = rebasePortSpots(
      start,
      { ...start, width: 260 },
      { a: { side: "bottom", offset: 0.6 } },
    );
    // It stays at world x = 100 + 0.6 * 200 = 220.
    expect(out.a?.side).toBe("bottom");
    expect(out.a?.offset).toBeCloseTo(120 / 260);
  });

  it("returns an empty record for no spots", () => {
    expect(rebasePortSpots(start, start, {})).toEqual({});
  });
});

describe("snapPortSpot", () => {
  const snapTo10 = (value: number): number => Math.round(value / 10) * 10;

  it("snaps the sliding coordinate while staying glued to the outline", () => {
    // Pointer near the left edge at world y=23 snaps the along-edge
    // coordinate to 20; the fixed x stays exactly on the outline.
    const spot = snapPortSpot(100, 60, 0, 0, 2, 23, snapTo10);
    expect(spot).toEqual({ side: "left", offset: 20 / 60 });
  });

  it("snaps horizontal sides along x", () => {
    const spot = snapPortSpot(100, 60, 0, 0, 23, 2, snapTo10);
    expect(spot).toEqual({ side: "top", offset: 20 / 100 });
  });
});

describe("findConnectTarget", () => {
  const parentBox: Box = { x: 0, y: 0, width: 400, height: 400 };
  const child1Box: Box = { x: 20, y: 50, width: 100, height: 80 };
  const child2Box: Box = { x: 200, y: 50, width: 100, height: 80 };

  const candidates = [
    {
      index: 0, // Parent
      box: parentBox,
      depth: 0,
      ports: [],
    },
    {
      index: 1, // Child 1 (Source)
      box: child1Box,
      depth: 1,
      ports: [{ label: "out", x: 120, y: 90 }],
    },
    {
      index: 2, // Child 2 (Target)
      box: child2Box,
      depth: 1,
      ports: [{ label: "in", x: 200, y: 90 }],
    },
  ];

  it("prioritizes child component over parent container when hovering inside child", () => {
    // Point at (250, 90) is inside both Parent (index 0, depth 0) and Child 2 (index 2, depth 1)
    const target = findConnectTarget({ x: 250, y: 90 }, 1, candidates);
    expect(target).toEqual({ compIndex: 2, portLabel: null });
  });

  it("snaps to port when hovering near port handle of child", () => {
    const target = findConnectTarget({ x: 205, y: 92 }, 1, candidates);
    expect(target).toEqual({ compIndex: 2, portLabel: "in" });
  });

  it("targets parent only when hovering outside all children", () => {
    // Point at (350, 350) is inside Parent but outside both children
    const target = findConnectTarget({ x: 350, y: 350 }, 1, candidates);
    expect(target).toEqual({ compIndex: 0, portLabel: null });
  });

  it("returns null when hovering outside all nodes", () => {
    const target = findConnectTarget({ x: 500, y: 500 }, 1, candidates);
    expect(target).toBeNull();
  });
});

describe("computeLcaScope", () => {
  it("returns the scope and each component's path relative to it", () => {
    expect(computeLcaScope("drone/flight-controller/mcu", "drone/imu")).toEqual(
      {
        lcaScopePath: "drone",
        fromComponent: "flight-controller/mcu",
        toComponent: "imu",
      },
    );
  });

  it("uses an empty path for the scope's own component", () => {
    expect(
      computeLcaScope("drone/flight-controller", "drone/flight-controller/mcu"),
    ).toEqual({
      lcaScopePath: "drone/flight-controller",
      fromComponent: "",
      toComponent: "mcu",
    });
  });

  it("rejects cross-system connections", () => {
    expect(computeLcaScope("drone1/sensor", "drone2/controller")).toBeNull();
  });
});

describe("dragConnection", () => {
  const box = (x: number, y: number): Box => ({
    x,
    y,
    width: 100,
    height: 100,
  });
  const end = (
    at: Box,
    side: DraggedEnd["side"],
    offset = 0.5,
    fixed = false,
  ): DraggedEnd => ({
    box: at,
    side,
    at: {
      x:
        side === "left"
          ? at.x
          : side === "right"
            ? at.x + at.width
            : at.x + at.width * offset,
      y:
        side === "top"
          ? at.y
          : side === "bottom"
            ? at.y + at.height
            : at.y + at.height * offset,
    },
    fixed,
  });
  const rounded = (spots: ReturnType<typeof dragConnection>) =>
    spots.map(
      (spot) =>
        spot && { ...spot, offset: Math.round(spot.offset * 1000) / 1000 },
    );
  const drag = (
    a: DraggedEnd,
    b: DraggedEnd,
    x: number,
    y: number,
    snap = (value: number) => value,
  ) => rounded(dragConnection(a, b, { x: 0, y: 0 }, { x, y }, snap));

  const left = end(box(0, 0), "right", 0.2);
  const right = end(box(300, 40), "left");

  it("levels both ports with the pointer", () => {
    expect(drag(left, right, 200, 70)).toEqual([
      { side: "right", offset: 0.7 },
      { side: "left", offset: 0.3 },
    ]);
  });

  it("stops where one side ends", () => {
    expect(drag(left, right, 200, -50)).toEqual([
      { side: "right", offset: 0.48 },
      { side: "left", offset: 0.08 },
    ]);
  });

  it("brings the ports as close as boxes that don't overlap let them", () => {
    expect(drag(left, end(box(300, 200), "left"), 200, 0)).toEqual([
      { side: "right", offset: 0.92 },
      { side: "left", offset: 0.08 },
    ]);
  });

  it("levels the pointer's x between a top and a bottom side", () => {
    const top = end(box(0, 0), "bottom");
    const bottom = end(box(20, 300), "top");
    expect(drag(top, bottom, 60, 200)).toEqual([
      { side: "bottom", offset: 0.6 },
      { side: "top", offset: 0.4 },
    ]);
  });

  it("lines the other port up with a shared one, which stays", () => {
    const shared = end(box(300, 40), "left", 0.5, true);
    expect(drag(left, shared, 200, 20)).toEqual([
      { side: "right", offset: 0.9 },
      null,
    ]);
  });

  it("moves both ports if both are shared", () => {
    const a = end(box(0, 0), "right", 0.2, true);
    const b = end(box(300, 0), "left", 0.5, true);
    expect(drag(a, b, 200, 70)).toEqual([
      { side: "right", offset: 0.7 },
      { side: "left", offset: 0.7 },
    ]);
  });

  it("moves a corner to the pointer", () => {
    expect(drag(left, end(box(300, 300), "top"), 330, 70)).toEqual([
      { side: "right", offset: 0.7 },
      { side: "top", offset: 0.3 },
    ]);
  });

  it("moves the same sides of two separate boxes by the same distance", () => {
    const a = end(box(0, 0), "right", 0.2);
    const b = end(box(300, 0), "right", 0.5);
    expect(drag(a, b, 500, 30)).toEqual([
      { side: "right", offset: 0.5 },
      { side: "right", offset: 0.8 },
    ]);
    // ...for as long as both have room.
    expect(drag(a, b, 500, 90)).toEqual([
      { side: "right", offset: 0.62 },
      { side: "right", offset: 0.92 },
    ]);
  });

  it("levels a part with the box around it", () => {
    const outer = end({ x: 0, y: 0, width: 400, height: 200 }, "left", 0.5);
    const inner = end(box(50, 40), "left", 0.2);
    expect(drag(outer, inner, 30, 90)).toEqual([
      { side: "left", offset: 0.45 },
      { side: "left", offset: 0.5 },
    ]);
  });

  it("snaps the level to the grid", () => {
    const snap = (value: number) => Math.round(value / 10) * 10;
    expect(drag(left, right, 0, 68, snap)).toEqual([
      { side: "right", offset: 0.7 },
      { side: "left", offset: 0.3 },
    ]);
  });
});
