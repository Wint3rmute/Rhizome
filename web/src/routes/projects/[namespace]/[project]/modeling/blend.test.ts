import { describe, expect, it } from "vitest";
import {
  advance,
  blendCamera,
  blendScenes,
  type Camera,
  easeInOutCubic,
  FIT_FRACTION,
  fitCamera,
  frameAt,
  openRegion,
  sceneBounds,
  TRANSITION_MS,
} from "./blend";
import type { DiagramScene } from "./scene";

function node(
  id: string,
  x: number,
  y: number,
  extra: Partial<DiagramScene["nodes"][number]> = {},
): DiagramScene["nodes"][number] {
  return {
    id,
    index: extra.index ?? 0,
    label: extra.label ?? id,
    box: { x, y, width: 100, height: 40, textAlign: "center" },
    selected: false,
    dimmed: false,
    reparentTarget: false,
    ports: [],
    handles: "none",
    ...extra,
  };
}

function scene(partial: Partial<DiagramScene> = {}): DiagramScene {
  return { nodes: [], edges: [], notes: [], overlays: [], ...partial };
}

function note(
  index: number,
  text: string,
  extra: Partial<DiagramScene["notes"][number]> = {},
): DiagramScene["notes"][number] {
  return {
    id: `note-${String(index)}`,
    index,
    text,
    x: 0,
    y: 0,
    scale: 1,
    selected: false,
    ...extra,
  };
}

const camera: Camera = { x: 0, y: 0, zoom: 1 };

describe("blendScenes", () => {
  it("moves and resizes a node that exists in both scenes", () => {
    const from = scene({ nodes: [node("a", 0, 0)] });
    const to = scene({
      nodes: [
        node("a", 100, 40, {
          box: { x: 100, y: 40, width: 200, height: 80, textAlign: "center" },
        }),
      ],
    });
    const mid = blendScenes(from, to, 0.5);
    expect(mid.nodes).toHaveLength(1);
    expect(mid.nodes[0]?.box).toEqual({
      x: 50,
      y: 20,
      width: 150,
      height: 60,
      textAlign: "center",
    });
    expect(mid.nodes[0]?.opacity).toBe(1);
  });

  it("fades a new node in at its target box", () => {
    const mid = blendScenes(
      scene(),
      scene({ nodes: [node("new", 10, 20)] }),
      0.5,
      0.8,
    );
    expect(mid.nodes[0]?.box).toMatchObject({ x: 10, y: 20 });
    expect(mid.nodes[0]?.opacity).toBeCloseTo(0.5);
  });

  it("fades a leaving node out at its last box", () => {
    const mid = blendScenes(
      scene({ nodes: [node("old", 4, 8)] }),
      scene(),
      0.25,
      0.2,
    );
    expect(mid.nodes).toHaveLength(1);
    expect(mid.nodes[0]?.opacity).toBeCloseTo(0.5);
  });

  it("keeps ports on matched nodes and lerps same-side offsets", () => {
    const from = scene({
      nodes: [
        node("a", 0, 0, {
          ports: [
            {
              label: "p",
              role: "provider",
              spot: { side: "right", offset: 0.2 },
            },
          ],
        }),
      ],
    });
    const to = scene({
      nodes: [
        node("a", 100, 40, {
          ports: [
            {
              label: "p",
              role: "provider",
              spot: { side: "right", offset: 0.8 },
            },
          ],
        }),
      ],
    });
    const mid = blendScenes(from, to, 0.5);
    expect(mid.nodes[0]?.ports).toEqual([
      { label: "p", role: "provider", spot: { side: "right", offset: 0.5 } },
    ]);
  });

  it("keeps shown ports shown mid-tween on matched nodes", () => {
    // homelab → laptop: the laptop node stays, its `visible` ports slide,
    // and the edges naming them leave. Dropping `visible` mid-tween made the
    // labels fade with the leaving edges and pop back in at t = 1.
    const port = (offset: number) => ({
      label: "wifi",
      role: "peer" as const,
      roleRaw: "peer",
      protocol: "data",
      spot: { side: "right" as const, offset },
      visible: true,
    });
    const from = scene({
      nodes: [node("laptop", 0, 0, { ports: [port(0.9)] })],
    });
    const to = scene({ nodes: [node("laptop", 0, 0, { ports: [port(0.8)] })] });
    const mid = blendScenes(from, to, 0.5);
    expect(mid.nodes[0]?.ports).toEqual([port(0.85)]);
  });

  it("fades a hidden-then-shown port in at its final spot", () => {
    // thinkcentre → homelab: ovh stays, its `eth` port is listed but hidden
    // in thinkcentre (default peer spot on the bottom edge) and shown at
    // left/0.2 in homelab. It must not slide from the hidden spot.
    const from = scene({
      nodes: [node("ovh", 0, 0, { ports: [{ label: "eth", role: "peer" }] })],
    });
    const shown = {
      label: "eth",
      role: "peer" as const,
      spot: { side: "left" as const, offset: 0.2 },
      visible: true,
    };
    const to = scene({ nodes: [node("ovh", 0, 0, { ports: [shown] })] });
    const early = blendScenes(from, to, 0.3, 0.3);
    expect(early.nodes[0]?.ports).toEqual([{ ...shown, opacity: 0 }]);
    const late = blendScenes(from, to, 0.8, 0.8);
    expect(late.nodes[0]?.ports[0]?.spot).toEqual(shown.spot);
    expect(late.nodes[0]?.ports[0]?.opacity).toBeCloseTo(0.5, 5);
  });

  it("keeps an arriving default-placed port where the target puts it", () => {
    // No explicit spot: the target's role default is pinned, so the dot
    // does not drift as sibling ports get blended spots.
    const from = scene({
      nodes: [node("a", 0, 0, { ports: [{ label: "p", role: "provider" }] })],
    });
    const to = scene({
      nodes: [
        node("a", 0, 0, {
          ports: [{ label: "p", role: "provider", visible: true }],
        }),
      ],
    });
    const mid = blendScenes(from, to, 0.5, 0.5);
    expect(mid.nodes[0]?.ports[0]?.spot).toEqual({
      side: "right",
      offset: 0.5,
    });
  });

  it("slides a port an edge drew in the old view", () => {
    // Not marked shown, but a drawn edge named it: it was on screen.
    const edge = {
      id: "e:0:1",
      label: "e",
      from: 0,
      to: 1,
      fromPort: "p",
      selected: false,
    };
    const b = node("b", 200, 0, { index: 1 });
    const from = scene({
      nodes: [
        node("a", 0, 0, {
          ports: [
            { label: "p", role: "peer", spot: { side: "right", offset: 0.2 } },
          ],
        }),
        b,
      ],
      edges: [edge],
    });
    const to = scene({
      nodes: [
        node("a", 0, 0, {
          ports: [
            {
              label: "p",
              role: "peer",
              spot: { side: "right", offset: 0.8 },
              visible: true,
            },
          ],
        }),
        b,
      ],
    });
    const mid = blendScenes(from, to, 0.5);
    expect(mid.nodes[0]?.ports[0]?.spot).toEqual({
      side: "right",
      offset: 0.5,
    });
    expect(mid.nodes[0]?.ports[0]?.opacity).toBeUndefined();
  });

  it("fades a shown-then-hidden port out where it was", () => {
    const shown = {
      label: "p",
      role: "peer" as const,
      spot: { side: "top" as const, offset: 0.3 },
      visible: true,
    };
    const hidden = { label: "p", role: "peer" as const };
    const from = scene({ nodes: [node("a", 0, 0, { ports: [shown] })] });
    const to = scene({ nodes: [node("a", 0, 0, { ports: [hidden] })] });
    const mid = blendScenes(from, to, 0.2, 0.2);
    expect(mid.nodes[0]?.ports[0]?.visible).toBe(true);
    expect(mid.nodes[0]?.ports[0]?.spot).toEqual(shown.spot);
    expect(mid.nodes[0]?.ports[0]?.opacity).toBeCloseTo(0.5, 5);
    const end = blendScenes(from, to, 0.5, 0.5);
    expect(end.nodes[0]?.ports[0]?.opacity).toBe(0);
  });

  it("fades a port out that the new view does not list", () => {
    // photos → laptop-vpn in Connections: a box lists the ports of the chosen
    // hop, so laptop goes from `browser` to `wireguard`.
    const port = (label: string) => ({
      label,
      role: "peer" as const,
      spot: { side: "bottom" as const, offset: 0.5 },
      visible: true,
    });
    const view = (label: string) =>
      scene({ nodes: [node("laptop", 0, 0, { ports: [port(label)] })] });
    const shown = (raw: number) =>
      blendScenes(
        view("browser"),
        view("wireguard"),
        raw,
        raw,
      ).nodes[0]?.ports.filter(({ opacity }) => opacity !== 0);
    expect(shown(0.2)).toEqual([
      { ...port("browser"), opacity: expect.closeTo(0.5, 5) as number },
    ]);
    expect(shown(0.5)).toEqual([]);
    expect(shown(0.8)).toEqual([
      { ...port("wireguard"), opacity: expect.closeTo(0.5, 5) as number },
    ]);
  });

  it("slides a port back to its role default on undo", () => {
    // Dragged right/0.8, undone to no-spot: the midpoint rides the outline
    // between the dragged dot and the provider default (right middle).
    const from = scene({
      nodes: [
        node("a", 0, 0, {
          ports: [
            {
              label: "p",
              role: "provider",
              spot: { side: "right", offset: 0.8 },
            },
          ],
        }),
      ],
    });
    const to = scene({
      nodes: [node("a", 0, 0, { ports: [{ label: "p", role: "provider" }] })],
    });
    const mid = blendScenes(from, to, 0.5);
    const spot = mid.nodes[0]?.ports[0]?.spot;
    expect(spot?.side).toBe("right");
    // Dragged y = 0.8 * 40 = 32, default y = 20 → midpoint 26 → offset 0.65.
    expect(spot?.offset).toBeCloseTo(0.65, 5);
  });

  it("slides a port along the outline when its side changes", () => {
    const from = scene({
      nodes: [
        node("a", 0, 0, {
          ports: [
            {
              label: "p",
              role: "peer",
              spot: { side: "left", offset: 0.5 },
            },
          ],
        }),
      ],
    });
    const to = scene({
      nodes: [
        node("a", 0, 0, {
          ports: [
            {
              label: "p",
              role: "peer",
              spot: { side: "right", offset: 0.5 },
            },
          ],
        }),
      ],
    });
    const mid = blendScenes(from, to, 0.5);
    // Straight-line midpoint (50, 20) projects onto the nearest side — the
    // dot travels the outline instead of cutting through the node.
    const spot = mid.nodes[0]?.ports[0]?.spot;
    expect(["top", "bottom"]).toContain(spot?.side);
  });

  it("keeps edge port refs so anchored routing survives the tween", () => {
    const edge = {
      id: "e:0:1",
      label: "e",
      from: 0,
      to: 1,
      fromPort: "p",
      toPort: "q",
      selected: false,
    };
    const nodes = [node("a", 0, 0), node("b", 200, 0, { index: 1 })];
    const mid = blendScenes(
      scene({ nodes, edges: [edge] }),
      scene({ nodes, edges: [edge] }),
      0.5,
    );
    expect(mid.edges[0]).toMatchObject({ fromPort: "p", toPort: "q" });
  });

  it("fades edges with their arriving or leaving endpoints even when both scenes list them", () => {
    // Read-only scenes (explore, inventory, book embeds) list every logical
    // edge and leave dropping unplaced endpoints to the canvas. Matching
    // those lists by id kept a leaving edge solid while its node faded, then
    // cut it at t = 1; an arriving edge was solid from the first frame.
    const edge = (id: string, from: number, to: number) => ({
      id,
      label: id,
      from,
      to,
      selected: false,
    });
    const edges = [
      edge("stay", 0, 1),
      edge("leave", 0, 2),
      edge("arrive", 0, 3),
    ];
    const a = node("a", 0, 0, { index: 0 });
    const b = node("b", 200, 0, { index: 1 });
    const gone = node("gone", 0, 200, { index: 2 });
    const fresh = node("fresh", 200, 200, { index: 3 });
    const from = scene({ nodes: [a, b, gone], edges });
    const to = scene({ nodes: [a, b, fresh], edges });
    const mid = blendScenes(from, to, 0.25, 0.2);
    expect(mid.edges.map((e) => [e.id, e.opacity])).toEqual([
      ["stay", 1],
      ["leave", 0.5],
      ["arrive", 0],
    ]);
  });

  it("drops edges neither scene can draw", () => {
    const orphan = { id: "x", label: "x", from: 7, to: 8, selected: false };
    const nodes = [node("a", 0, 0)];
    const mid = blendScenes(
      scene({ nodes, edges: [orphan] }),
      scene({ nodes, edges: [orphan] }),
      0.5,
    );
    expect(mid.edges).toEqual([]);
  });

  it("paints an arriving container behind the children it already holds", () => {
    // Switching from a view without the parent (`main`) to one that places it
    // (`drone-overview`): the arriving container must not cover its children.
    const from = scene({
      nodes: [
        node("drone/fc", 100, 100, { index: 1, parentIndex: 0 }),
        node("drone/fc/mcu", 120, 120, { index: 2, parentIndex: 1 }),
      ],
    });
    const to = scene({
      nodes: [
        node("drone", 0, 0, { index: 0 }),
        node("drone/fc", 100, 100, { index: 1, parentIndex: 0 }),
      ],
    });
    const mid = blendScenes(from, to, 0.5);
    expect(mid.nodes.map((n) => n.id)).toEqual([
      "drone",
      "drone/fc",
      "drone/fc/mcu",
    ]);
  });

  it("hands a changed text alignment to the renderer to slide", () => {
    const from = scene({ nodes: [node("fc", 0, 0)] });
    const to = scene({
      nodes: [
        node("fc", 0, 0, {
          box: { x: 0, y: 0, width: 100, height: 40, textAlign: "top-left" },
        }),
      ],
    });
    const mid = blendScenes(from, to, 0.25);
    expect(mid.nodes[0]?.box.textAlign).toBe("top-left");
    expect(mid.nodes[0]?.labelTween).toEqual({ from: "center", t: 0.25 });
  });

  it("hands a changed font size to the renderer to grow", () => {
    const from = scene({
      nodes: [
        node("fc", 0, 0, {
          box: { x: 0, y: 0, width: 100, height: 40, textAlign: "center" },
        }),
      ],
    });
    const to = scene({
      nodes: [
        node("fc", 0, 0, {
          box: {
            x: 0,
            y: 0,
            width: 100,
            height: 40,
            textAlign: "center",
            fontSize: "xl",
          },
        }),
      ],
    });
    const mid = blendScenes(from, to, 0.5);
    expect(mid.nodes[0]?.box.fontSize).toBe("xl");
    expect(mid.nodes[0]?.labelTween).toEqual({ from: "center", t: 0.5 });

    // ...and back down, remembering the size it is leaving.
    const back = blendScenes(to, from, 0.5);
    expect(back.nodes[0]?.labelTween).toEqual({
      from: "center",
      fromFontSize: "xl",
      t: 0.5,
    });
  });

  it("treats an unset font size as medium", () => {
    const from = scene({ nodes: [node("fc", 0, 0)] });
    const to = scene({
      nodes: [
        node("fc", 0, 0, {
          box: {
            x: 0,
            y: 0,
            width: 100,
            height: 40,
            textAlign: "center",
            fontSize: "medium",
          },
        }),
      ],
    });
    expect(blendScenes(from, to, 0.5).nodes[0]?.labelTween).toBeUndefined();
  });

  it("leaves the label alone when the alignment does not change", () => {
    const from = scene({ nodes: [node("fc", 0, 0)] });
    const to = scene({ nodes: [node("fc", 50, 0)] });
    expect(blendScenes(from, to, 0.5).nodes[0]?.labelTween).toBeUndefined();
  });

  it("returns the destination scene unchanged at t = 1", () => {
    const to = scene({
      nodes: [node("a", 1, 2, { selected: true, handles: "both" })],
    });
    expect(blendScenes(scene(), to, 1)).toBe(to);
  });

  it("strips selection chrome while a tween is in flight", () => {
    const mid = blendScenes(
      scene({
        nodes: [node("a", 0, 0, { selected: true, handles: "resize" })],
      }),
      scene({ nodes: [node("a", 10, 0, { selected: true, handles: "both" })] }),
      0.5,
    );
    expect(mid.nodes[0]?.selected).toBe(false);
    expect(mid.nodes[0]?.handles).toBe("none");
    expect(mid.overlays).toEqual([]);
  });

  it("stops every edge highlight while a tween is in flight", () => {
    const highlighted = (id: string, to: number) => ({
      id,
      label: id,
      from: 0,
      to,
      selected: true,
      realizing: true,
    });
    const a = node("a", 0, 0, { index: 0 });
    const b = node("b", 200, 0, { index: 1 });
    const gone = node("gone", 0, 200, { index: 2 });
    const fresh = node("fresh", 200, 200, { index: 3 });
    const edges = [
      highlighted("stay", 1),
      highlighted("leave", 2),
      highlighted("arrive", 3),
    ];
    const mid = blendScenes(
      scene({ nodes: [a, b, gone], edges }),
      scene({ nodes: [a, b, fresh], edges }),
      0.5,
    );
    expect(mid.edges).toHaveLength(3);
    for (const edge of mid.edges) {
      expect(edge).toMatchObject({ selected: false, realizing: false });
    }
  });

  describe("between connection breakdowns", () => {
    const hop = (
      id: string,
      y: number,
      extra: Partial<DiagramScene["edges"][number]> = {},
    ): DiagramScene["edges"][number] => ({
      id,
      label: id,
      from: 0,
      to: 1,
      selected: false,
      pins: { a: { x: 0, y }, b: { x: 100 + y, y } },
      ...extra,
    });

    it("moves a hop with its pins, wherever the boxes are", () => {
      const mid = blendScenes(
        scene({ edges: [hop("wan", 0), hop("lan", 0)] }),
        scene({ edges: [hop("wan", 60), hop("wifi", 60)] }),
        0.5,
        0.3,
      );
      expect(
        mid.edges.map(({ id, pins, opacity }) => [id, pins?.b, opacity]),
      ).toEqual([
        ["wan", { x: 130, y: 30 }, 1],
        ["lan", { x: 100, y: 0 }, expect.closeTo(0.25)],
        ["wifi", { x: 160, y: 60 }, 0],
      ]);
    });

    it("keeps the selected hop selected", () => {
      const mid = blendScenes(
        scene({ edges: [hop("wan", 0, { selected: true }), hop("lan", 0)] }),
        scene({ edges: [hop("wan", 60), hop("lan", 60, { selected: true })] }),
        0.5,
      );
      expect(mid.edges.map(({ id, selected }) => [id, selected])).toEqual([
        ["wan", false],
        ["lan", true],
      ]);
    });

    it("fades one caption out and the next one in", () => {
      const says = (text: string) => ({
        caption: { parts: [{ text }], beside: false },
      });
      const captions = (raw: number) =>
        blendScenes(
          scene({
            edges: [
              hop("wan", 0, says("ip")),
              hop("lan", 0, says("wire")),
              hop("vpn", 0, says("udp")),
            ],
          }),
          scene({
            edges: [
              hop("wan", 60, says("3 hops")),
              hop("lan", 60, says("wire")),
              hop("vpn", 60),
            ],
          }),
          0.5,
          raw,
        ).edges.map(({ caption }) =>
          caption ? [caption.parts[0]?.text, caption.opacity ?? 1] : null,
        );
      expect(captions(0.1)).toEqual([
        ["ip", expect.closeTo(0.75)],
        ["wire", 1],
        ["udp", expect.closeTo(0.75)],
      ]);
      expect(captions(0.9)).toEqual([
        ["3 hops", expect.closeTo(0.75)],
        ["wire", 1],
        null,
      ]);
    });

    it("moves the lines both have, under the ones that arrive", () => {
      const line = (id: string, x: number, bottom: number) => ({
        id,
        kind: "guide" as const,
        points: [
          { x, y: 0 },
          { x, y: bottom },
        ],
      });
      const mid = blendScenes(
        scene({ lines: [line("router", 0, 100), line("switch", 50, 100)] }),
        scene({ lines: [line("ovh", 80, 100), line("router", 40, 200)] }),
        0.5,
        0.9,
      );
      expect(
        mid.lines?.map(({ id, points, opacity }) => [id, points[1], opacity]),
      ).toEqual([
        ["switch", { x: 50, y: 100 }, 0],
        ["ovh", { x: 80, y: 100 }, expect.closeTo(0.75)],
        ["router", { x: 20, y: 150 }, 1],
      ]);
    });
  });

  it("fades every note out and in, even when both views use note-0", () => {
    const from = scene({
      notes: [
        {
          id: "note-0",
          index: 0,
          text: "old",
          x: 0,
          y: 0,
          scale: 1,
          selected: false,
        },
      ],
    });
    const to = scene({
      notes: [
        {
          id: "note-0",
          index: 0,
          text: "new",
          x: 40,
          y: 10,
          scale: 1,
          selected: false,
        },
      ],
    });
    const mid = blendScenes(from, to, 0.5, 0.2);
    expect(mid.notes.map((note) => note.id)).toEqual([
      "out:note-0",
      "in:note-0",
    ]);
    expect(mid.notes[0]).toMatchObject({ text: "old", x: 0, opacity: 0.5 });
    expect(mid.notes[1]).toMatchObject({ text: "new", x: 40, opacity: 0 });
  });

  it("keeps an unchanged note solid when both scenes show the same view", () => {
    const from = scene({ notes: [note(0, "a"), note(1, "b", { x: 50 })] });
    const to = scene({ notes: [note(0, "a"), note(1, "b", { x: 50 })] });
    const mid = blendScenes(from, to, 0.5, 0.5, true);
    expect(mid.notes.map((n) => [n.id, n.text, n.opacity])).toEqual([
      ["note-0", "a", 1],
      ["note-1", "b", 1],
    ]);
  });

  it("still fades an unchanged note when the view changes", () => {
    const from = scene({ notes: [note(0, "a")] });
    const to = scene({ notes: [note(0, "a")] });
    // Both ways round, so a cached plan of one kind never serves the other.
    expect(blendScenes(from, to, 0.5, 0.5, true).notes).toHaveLength(1);
    expect(blendScenes(from, to, 0.5, 0.5, false).notes).toHaveLength(2);
    expect(blendScenes(from, to, 0.5, 0.5, true).notes).toHaveLength(1);
  });

  it("matches same-view notes by content, not by their place in the list", () => {
    const from = scene({ notes: [note(0, "gone"), note(1, "stays")] });
    const to = scene({ notes: [note(0, "stays")] });
    const mid = blendScenes(from, to, 0.5, 0.2, true);
    expect(mid.notes.map((n) => [n.id, n.text, n.opacity])).toEqual([
      ["out:note-0", "gone", 0.5],
      ["note-0", "stays", 1],
    ]);
  });

  it.each([
    ["moved", { x: 40 }],
    ["resized", { scale: 2 }],
    ["edited", { text: "b" }],
  ])("fades a same-view note that was %s", (_, change) => {
    const from = scene({ notes: [note(0, "a")] });
    const to = scene({ notes: [note(0, "a", change)] });
    const mid = blendScenes(from, to, 0.5, 0.2, true);
    expect(mid.notes.map((n) => [n.id, n.opacity])).toEqual([
      ["out:note-0", 0.5],
      ["in:note-0", 0],
    ]);
  });

  it("pairs identical same-view notes one to one", () => {
    const from = scene({ notes: [note(0, "a"), note(1, "a")] });
    const to = scene({ notes: [note(0, "a")] });
    const mid = blendScenes(from, to, 0.5, 0.2, true);
    expect(mid.notes.map((n) => n.id)).toEqual(["out:note-1", "note-0"]);
  });
});

describe("camera", () => {
  it("fits a diagram the way the modeling canvas zoom-to-fill does", () => {
    const fitted = fitCamera(
      { x: 0, y: 0, width: 200, height: 100 },
      { width: 400, height: 400 },
    );
    expect(fitted.zoom).toBeCloseTo(FIT_FRACTION * 2);
    expect(fitted.x).toBeCloseTo(100 - 400 / fitted.zoom / 2);
    expect(fitted.y).toBeCloseTo(50 - 400 / fitted.zoom / 2);
  });

  it("blends the camera and hits both endpoints", () => {
    const from = { x: 0, y: 0, zoom: 1 };
    const to = { x: 100, y: 40, zoom: 2 };
    expect(blendCamera(from, to, 0)).toEqual(from);
    expect(blendCamera(from, to, 1)).toEqual(to);
  });

  it("keeps a pure zoom centred while blending (no corner drift)", () => {
    // Same centre on screen at both ends, only the zoom differs.
    const width = 800;
    const height = 600;
    const centre = { x: 500, y: 300 };
    const at = (zoom: number) => ({
      zoom,
      x: centre.x - width / zoom / 2,
      y: centre.y - height / zoom / 2,
    });
    for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const cam = blendCamera(at(0.2), at(1), t);
      expect(cam.x + width / cam.zoom / 2).toBeCloseTo(centre.x);
      expect(cam.y + height / cam.zoom / 2).toBeCloseTo(centre.y);
    }
  });

  it("bounds include notes as well as nodes", () => {
    const bounds = sceneBounds(
      scene({
        nodes: [node("a", 0, 0)],
        notes: [
          {
            id: "n",
            index: 0,
            text: "far",
            x: 500,
            y: 0,
            scale: 1,
            selected: false,
          },
        ],
      }),
    );
    expect(bounds?.x).toBeLessThanOrEqual(0);
    expect(bounds?.width).toBeGreaterThan(400);
  });
});

describe("advance", () => {
  const from = scene({ nodes: [node("a", 0, 0)] });
  const to = scene({ nodes: [node("a", 0, 100)] });

  it("cuts immediately when reduced motion is on", () => {
    const next = advance(
      { scene: from, camera },
      { scene: to, camera: { x: 10, y: 0, zoom: 1 } },
      {
        transition: true,
        moveCamera: true,
        reducedMotion: true,
        now: 0,
        tween: null,
      },
    );
    expect(next.scene).toBe(to);
    expect(next.camera).toEqual({ x: 10, y: 0, zoom: 1 });
    expect(next.settling).toBe(false);
    expect(next.tween).toBeNull();
  });

  it("does not move the camera when asked not to", () => {
    const next = advance(
      { scene: from, camera: { x: 5, y: 6, zoom: 1 } },
      { scene: to, camera: { x: 90, y: 0, zoom: 2 } },
      {
        transition: false,
        moveCamera: false,
        reducedMotion: false,
        now: 0,
        tween: null,
      },
    );
    expect(next.camera).toEqual({ x: 5, y: 6, zoom: 1 });
  });

  it("retargets an in-flight tween from the current frame", () => {
    const started = advance(
      { scene: from, camera },
      { scene: to, camera },
      {
        transition: true,
        moveCamera: false,
        reducedMotion: false,
        now: 0,
        tween: null,
      },
    );
    const tween = started.tween;
    if (!tween) throw new Error("expected a tween to be in flight");
    const mid = frameAt(tween, TRANSITION_MS / 2);
    const third = scene({ nodes: [node("a", 0, 80)] });
    const retargeted = advance(
      { scene: mid.scene, camera: mid.camera },
      { scene: third, camera },
      {
        transition: true,
        moveCamera: false,
        reducedMotion: false,
        now: 500,
        tween,
      },
    );
    expect(retargeted.tween?.fromScene.nodes[0]?.box.y).toBeGreaterThan(0);
    expect(retargeted.tween?.toScene).toBe(third);
    expect(retargeted.tween?.startedAt).toBe(500);
  });

  it("eases in and out: slow at both ends, symmetric around the middle", () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    // Gentle start and gentle finish, rather than an abrupt one.
    expect(easeInOutCubic(0.1)).toBeLessThan(0.1);
    expect(easeInOutCubic(0.9)).toBeGreaterThan(0.9);
    expect(easeInOutCubic(0.25) + easeInOutCubic(0.75)).toBeCloseTo(1);
    // Out-of-range progress clamps instead of overshooting.
    expect(easeInOutCubic(-1)).toBe(0);
    expect(easeInOutCubic(2)).toBe(1);
  });

  it("starts a tween slowly instead of jumping ahead", () => {
    const started = advance(
      { scene: from, camera },
      { scene: to, camera },
      {
        transition: true,
        moveCamera: false,
        reducedMotion: false,
        now: 0,
        tween: null,
        durationMs: 1000,
      },
    );
    if (!started.tween) throw new Error("expected a tween to be in flight");
    const early = frameAt(started.tween, 100).scene.nodes[0]?.box.y ?? 0;
    const fromY = from.nodes[0]?.box.y ?? 0;
    const toY = to.nodes[0]?.box.y ?? 0;
    // 10% of the time in covers less than 10% of the distance.
    expect(Math.abs(early - fromY)).toBeLessThan(Math.abs(toY - fromY) * 0.1);
  });

  it("uses a custom duration when provided", () => {
    const next = advance(
      { scene: from, camera },
      { scene: to, camera },
      {
        transition: true,
        moveCamera: false,
        reducedMotion: false,
        now: 0,
        tween: null,
        durationMs: 1200,
      },
    );
    expect(next.tween?.duration).toBe(1200);
  });

  it("cuts immediately when the duration is zero", () => {
    const next = advance(
      { scene: from, camera },
      { scene: to, camera: { x: 10, y: 0, zoom: 1 } },
      {
        transition: true,
        moveCamera: true,
        reducedMotion: false,
        now: 0,
        tween: null,
        durationMs: 0,
      },
    );
    expect(next.scene).toBe(to);
    expect(next.settling).toBe(false);
    expect(next.tween).toBeNull();
  });
});

describe("openRegion", () => {
  const phone = { width: 390, height: 800 };
  const bounds = { x: 0, y: 0, width: 200, height: 100 };

  it("frames below a panel on top, above one on the bottom", () => {
    const covered = { width: 422, height: 300 };
    expect(openRegion(phone, covered, bounds)).toEqual({
      left: 0,
      top: 300,
      width: 390,
      height: 500,
    });
    expect(openRegion(phone, { ...covered, bottom: true }, bounds)).toEqual({
      left: 0,
      top: 0,
      width: 390,
      height: 500,
    });
  });
});
