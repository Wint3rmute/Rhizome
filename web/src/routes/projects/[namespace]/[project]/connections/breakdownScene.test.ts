import init from "rhizome";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { compile_system } from "../../../../../rhizome_wasm_wrapper";
import {
  computePortPositions,
  labelHangingY,
  nodeLabelLayout,
  type Box,
} from "../modeling/geometry";
import { TAG, tagWidth } from "../modeling/tag";
import {
  breakdown,
  connectionIndex,
  type Breakdown,
  type Occurrence,
} from "./breakdown";
import {
  breakdownScene,
  fitFrame,
  measure,
  occupied,
  onPaper,
} from "./breakdownScene";
import { layout } from "./routeLayout";

const repo = resolve(__dirname, "../../../../../../..");
beforeAll(async () => {
  await init({
    module_or_path: await readFile(
      resolve(repo, "crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm"),
    ),
  });
});

const example = (path: string) => readFile(resolve(repo, path), "utf8");
const homelab = () => example("examples/homelab/main.hcl");
const nestedRoute = () => example("web/e2e/nested-route.hcl");

/** Three cables between two servers. The second is declared from the far end. */
const PARALLEL = `protocol "ip" {}
protocol "wire" {
  leaf         = true
  encapsulates = ["ip"]
}
component "server" {
  leaf = true
  port "ip" { protocol = "ip" }
  port "eth1" { protocol = "wire" }
  port "eth2" { protocol = "wire" }
  port "eth3" { protocol = "wire" }
}
system "rack" {
  instance "a" { source = "server" }
  instance "b" { source = "server" }
  connection "link" {
    from        = "a/ip"
    to          = "b/ip"
    realized_by = ["cable-1", "cable-2", "cable-3"]
  }
  connection "cable-1" {
    from = "a/eth1"
    to   = "b/eth1"
  }
  connection "cable-2" {
    from = "b/eth2"
    to   = "a/eth2"
  }
  connection "cable-3" {
    from = "a/eth3"
    to   = "b/eth3"
  }
}`;

function graphs(text: string, name?: string): Breakdown[] {
  const result = compile_system([{ filename: "main.hcl", content: text }]);
  const model = result.model();
  if (!model) throw new Error("Cannot compile the model");
  const index = connectionIndex(model);
  return index
    .filter((c) => name === undefined || c.ref.label === name)
    .map((root) => breakdown(model, index, root, result.diagnostics()));
}
function graph(text: string, name: string): Breakdown {
  const [g] = graphs(text, name);
  if (!g) throw new Error(`Missing ${name}`);
  return g;
}

/** Homelab without the last leg of its route, which blocks it. */
const blockedHomelab = async () =>
  (await homelab()).replace('realized_by  = ["thinkcentre-wan"]', "");

/** The nth visit to a connection. */
function hop(g: Breakdown, label: string, nth = 0): Occurrence {
  const entry = g.entries.find((n) => n.entry.ref.label === label);
  const visit = entry?.copies[nth];
  if (!visit) throw new Error(`Missing ${label}`);
  return visit;
}

function draw(
  g: Breakdown,
  {
    selected = g.root,
    limit = g.depth,
    area = { width: 1112, height: 550 },
  } = {},
) {
  const drawing = layout(g.root, limit, g.keys);
  const frame = fitFrame(area, measure(drawing, limit));
  return { frame, scene: breakdownScene(g, drawing, frame, selected, limit) };
}

describe("fitFrame", () => {
  // The Homelab route: seven places, five layers, "home-uplink" on one span.
  const route = { columns: 7, rows: 5, pitch: 108, name: 90 };

  it.each([
    [952, 430], // 1280x720 window beside the list
    [952, 387], // the same, above a list of blockers
    [1038, 478], // 1366x768
    [1112, 550], // 1440x900
    [1592, 730], // 1920x1080
  ])("shows the Homelab route in a %sx%s area without scrolling", (w, h) => {
    const frame = fitFrame({ width: w, height: h }, route);
    expect(frame.width).toBeLessThanOrEqual(w);
    expect(frame.height).toBeLessThanOrEqual(h);
  });

  it("keeps boxes and rows on the diagram grid, on whole pixels", () => {
    for (let width = 600; width <= 2400; width += 37)
      for (const columns of [2, 3, 4, 7]) {
        const area = { width, height: width / 2 };
        const { line, ...frame } = fitFrame(area, { ...route, columns });
        for (const length of [
          ...[frame.pitch, frame.rowPitch, frame.box.width],
          ...[line.x, line.y, line.width, line.height],
        ])
          expect(Math.abs(length % 10)).toBe(0);
        expect((frame.zoom * 10) % 1).toBeCloseTo(0);
      }
  });

  it("zooms in when there is room, and never past a readable size", () => {
    const at = (width: number, height: number) =>
      fitFrame({ width, height }, route).zoom;
    expect(at(1112, 550)).toBe(1.2);
    expect(at(1592, 730)).toBe(1.5);
    expect(at(4000, 2000)).toBe(1.5);
  });

  it("scrolls instead of shrinking the text or squeezing the labels", () => {
    const frame = fitFrame({ width: 640, height: 200 }, route);
    expect(frame.zoom).toBe(1.2);
    expect(frame.pitch).toBeGreaterThanOrEqual(route.pitch);
    expect(frame.width).toBeGreaterThan(640);
    expect(frame.height).toBeGreaterThan(200);
  });

  it("keeps a few places together instead of spreading them to the edges", () => {
    const frame = fitFrame(
      { width: 2200, height: 700 },
      { columns: 2, rows: 4, pitch: 80, name: 40 },
    );
    expect(frame.pitch).toBe(200);
  });

  it("makes room for long names before cutting them off", () => {
    const frame = fitFrame(
      { width: 1112, height: 550 },
      { ...route, pitch: 146, name: 131 },
    );
    expect(frame.pitch).toBeGreaterThanOrEqual(150);
    expect(frame.box.width).toBeGreaterThanOrEqual(131);
    expect(frame.box.width).toBeLessThan(frame.pitch);
    const absurd = fitFrame(
      { width: 1112, height: 550 },
      { ...route, pitch: 900, name: 900 },
    );
    expect(absurd.pitch).toBeLessThanOrEqual(200);
  });
});

describe("onPaper", () => {
  /** The middle of the line of component boxes. */
  function middle(nodes: readonly { box: Box }[]) {
    const [first, last] = [nodes[0]?.box, nodes.at(-1)?.box];
    if (!first || !last) throw new Error("Nothing is drawn");
    return {
      x: (first.x + last.x + last.width) / 2,
      y: first.y + first.height / 2,
    };
  }
  const areas = [
    { width: 952, height: 387 },
    { width: 1112, height: 517 },
    { width: 1112, height: 550 },
    { width: 1592, height: 730 },
  ];

  it("shows the middle of the boxes at one point, whatever it draws", async () => {
    const text = await homelab();
    const heights = new Set<number>();
    for (const area of areas)
      for (const g of graphs(text))
        for (let limit = 1; limit <= g.depth; limit++) {
          const { frame, scene } = draw(g, { limit, area });
          const { width, height, camera } = onPaper(frame, area);
          expect({ width, height }).toEqual(area);
          const at = middle(scene.nodes);
          const x = (at.x - camera.x) * camera.zoom;
          expect(Math.abs(x - width / 2)).toBeLessThanOrEqual(1);
          heights.add(Math.floor((at.y - camera.y) * camera.zoom));
          // A transition zooms around what stays where it is. That is the
          // middle, up to half a step of the grid.
          expect([50, 55]).toContain(at.x);
          expect([50, 55]).toContain(at.y);
        }
    expect(heights.size).toBe(1);
  });

  it("puts lines on whole pixels", async () => {
    const text = await homelab();
    for (const area of [...areas, { width: 953, height: 388 }])
      for (const g of graphs(text)) {
        const { frame, scene } = draw(g, { area });
        const { camera } = onPaper(frame, area);
        const edges = scene.nodes.flatMap(({ box: { x, y, width, height } }) =>
          [x - camera.x, x + width - camera.x].concat(
            [y, y + height].map((edge) => edge - camera.y),
          ),
        );
        for (const edge of edges)
          expect((edge * camera.zoom) % 1).toBeCloseTo(0.5);
      }
  });

  it("grows with a drawing that does not fit, which stays in the middle", async () => {
    const area = { width: 400, height: 300 };
    const { frame, scene } = draw(graph(await homelab(), "photos"), { area });
    const { width, height, camera } = onPaper(frame, area);
    expect({ width, height }).toEqual({
      width: frame.width,
      height: frame.height,
    });
    expect(width).toBeGreaterThan(area.width);
    expect(height).toBeGreaterThan(area.height);
    const x = (middle(scene.nodes).x - camera.x) * camera.zoom;
    expect(Math.abs(x - width / 2)).toBeLessThanOrEqual(1);
  });
});

describe("the ports on the boxes", () => {
  const area = { width: 1112, height: 550 };

  /** What every box shows while the nth hop called `label` is selected. */
  function ports(g: Breakdown, label: string, nth = 0, size = area) {
    const { scene } = draw(g, { selected: hop(g, label, nth), area: size });
    return scene.nodes.map((n) =>
      n.ports.map(({ label, spot }) => {
        const { side = "", offset = 0.5 } = spot ?? {};
        const corner = offset < 0.5 ? " left" : offset > 0.5 ? " right" : "";
        return `${label} ${side}${corner}`;
      }),
    );
  }

  it("name the selected layer, with the path of a nested one", async () => {
    const g = graph(await homelab(), "photos");
    const none: string[] = [];
    expect(ports(g, "photos")).toEqual([
      ["browser bottom"],
      none,
      none,
      none,
      none,
      none,
      ["immich/http bottom"],
    ]);
    // Both VPNs end at the same port of ovh, which is named once.
    expect(ports(g, "laptop-vpn")).toEqual([
      ["wireguard bottom"],
      none,
      none,
      ["wireguard bottom"],
      none,
      none,
      ["wireguard bottom"],
    ]);
  });

  it("are the selected hop's own at its ends, and both elsewhere", async () => {
    const g = graph(await homelab(), "photos");
    const out = ports(g, "home-uplink", 0);
    expect(out.slice(0, 4)).toEqual([
      ["wifi bottom"],
      ["wan bottom"],
      ["home bottom"],
      ["eth bottom"],
    ]);
    // On the way back the same places are passed in the other order.
    expect(out[4]).toEqual(["datacentre bottom left", "home bottom right"]);
    expect(out[5]).toEqual(["wan bottom left", "eth bottom right"]);
    const back = ports(g, "home-uplink", 1);
    expect(back[1]).toEqual(["wifi bottom left", "wan bottom right"]);
    expect(back[2]).toEqual(["home bottom left", "datacentre bottom right"]);
    expect(back[4]).toEqual(["home bottom"]);
    expect(back[5]).toEqual(["wan bottom"]);
  });

  it("fill the lower corners of a box that shows two", async () => {
    // A name of one letter is too short for that. It stands clear of the
    // corner, not a hairline beside it.
    const text = (await homelab())
      .replaceAll('"wan"', '"w"')
      .replaceAll('/wan"', '/w"');
    const g = graph(text, "photos");
    const { scene } = draw(g, { selected: hop(g, "ethernet") });
    const spaces = scene.nodes.slice(1, 3).map(({ box, ports }) => {
      expect(box).toMatchObject({ width: 100, height: 100 });
      const [left, right] = computePortPositions(100, 100, ports);
      if (!left || !right) throw new Error("Missing a port");
      expect([left.y, right.y]).toEqual([100, 100]);
      return [
        left.x - tagWidth(left.label) / 2,
        100 - right.x - tagWidth(right.label) / 2,
      ].map((space) => Math.round(space * 100) / 100);
    });
    // wifi and w, home and datacentre.
    expect(spaces).toEqual([
      [0, 4],
      [0, 0],
    ]);
  });

  it("raise one of two that do not fit side by side", async () => {
    const g = graph(await homelab(), "photos");
    const { scene } = draw(g, {
      selected: hop(g, "ethernet"),
      area: { width: 952, height: 480 },
    });
    const at = (index: number) => {
      const box = scene.nodes[index];
      if (!box) throw new Error("Missing a box");
      expect(box.box).toMatchObject({ width: 90, height: 90 });
      return computePortPositions(90, 90, box.ports).map((p) => p.y);
    };
    const [home = 0, datacentre = 0] = at(2);
    expect(home).toBeLessThan(datacentre - 13);
    const [wifi, wan] = at(1);
    expect(wifi).toBe(wan);
    // A low box has no second line for them.
    expect(ports(g, "ethernet", 0, { width: 952, height: 300 })[2]).toEqual([
      "home bottom",
    ]);
  });

  it("follow the selected hop between parallel cables", () => {
    const g = graph(PARALLEL, "link");
    expect(ports(g, "link")).toEqual([["ip bottom"], ["ip bottom"]]);
    expect(ports(g, "cable-2")).toEqual([["eth2 bottom"], ["eth2 bottom"]]);
    expect(ports(g, "cable-3")).toEqual([["eth3 bottom"], ["eth3 bottom"]]);
  });
});

describe("measure", () => {
  const needs = (g: Breakdown, limit = g.depth) =>
    measure(layout(g.root, limit, g.keys), limit);

  it("fits the longest name on the shortest hop, and every component name", async () => {
    const { columns, rows, pitch, name } = needs(
      graph(await homelab(), "photos"),
    );
    expect({ columns, rows }).toEqual({ columns: 7, rows: 5 });
    // "home-uplink" between two places, "thinkcentre" in its box.
    expect(pitch).toBeCloseTo(107.4);
    expect(name).toBeCloseTo(89.8);
  });

  it("counts the icon of an incomplete hop and the line under a name", async () => {
    expect(
      needs(graph(await blockedHomelab(), "thinkcentre-vpn")).pitch,
    ).toBeCloseTo(141);
    // A leaf, its protocol and a warning are wider than the name "cable-1".
    expect(needs(graph(PARALLEL, "link")).pitch).toBeCloseTo(85.8);
    const unfit = PARALLEL.replace('encapsulates = ["ip"]', "");
    expect(needs(graph(unfit, "link")).pitch).toBeCloseTo(117.8);
  });

  it("makes a box as wide as the ports it may show", async () => {
    // Single letters for names, but ports of the systems inside.
    expect(needs(graph(await nestedRoute(), "query")).name).toBeCloseTo(51.2);
  });
});

describe("breakdownScene", () => {
  const ids = (items: { id: string }[]) => items.map((item) => item.id);
  type Scene = ReturnType<typeof breakdownScene>;
  const edge = (scene: Scene, label: string, nth = 0) => {
    const found = scene.edges.filter((e) => e.label === label)[nth];
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };

  it("draws a box per visit to a place and tells the visits apart", async () => {
    const { scene } = draw(graph(await homelab(), "photos"));
    expect(ids(scene.nodes)).toEqual([
      "homelab/laptop",
      "homelab/router",
      "homelab/internet",
      "homelab/ovh",
      "homelab/internet//2",
      "homelab/router//2",
      "homelab/thinkcentre",
    ]);
    expect(scene.nodes.map((n) => n.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(new Set(ids(scene.edges)).size).toBe(12);
  });

  it("keeps the ids that a transition goes by when layers are hidden", async () => {
    const g = graph(await homelab(), "photos");
    const all = draw(g).scene;
    for (let limit = 1; limit < g.depth; limit++) {
      const { scene } = draw(g, { limit });
      expect(scene.edges.length).toBeLessThan(all.edges.length);
      expect(ids(all.edges)).toEqual(expect.arrayContaining(ids(scene.edges)));
      expect(ids(all.lines)).toEqual(expect.arrayContaining(ids(scene.lines)));
    }
    expect(ids(all.nodes)).toEqual(
      expect.arrayContaining(ids(draw(g, { limit: g.depth - 1 }).scene.nodes)),
    );
  });

  it("gives a shared hop the same id wherever it is drawn", async () => {
    const text = await homelab();
    const shared = (name: string) =>
      ids(draw(graph(text, name)).scene.edges).filter((id) =>
        id.includes("home-uplink"),
      );
    expect(shared("laptop-vpn")).toHaveLength(1);
    expect(shared("photos")).toEqual([
      ...shared("laptop-vpn"),
      `${String(shared("laptop-vpn")[0])}//2`,
    ]);
  });

  it("marks the selected hop, and its other visits in the same colour", async () => {
    const g = graph(await homelab(), "photos");
    const { scene } = draw(g, { selected: hop(g, "home-uplink", 1) });
    expect(edge(scene, "home-uplink", 0)).toMatchObject({
      selected: false,
      tone: "accent",
    });
    expect(edge(scene, "home-uplink", 1).selected).toBe(true);
    expect(scene.edges.filter((e) => e.selected)).toHaveLength(1);
    expect(edge(scene, "wifi").tone).toBeUndefined();
  });

  it("marks a blocker, what it blocks and a hop that is off route", async () => {
    const blocked = draw(graph(await blockedHomelab(), "photos")).scene;
    expect(edge(blocked, "thinkcentre-vpn")).toMatchObject({
      status: "blocker",
      tone: "warning",
    });
    expect(edge(blocked, "vpn-network").status).toBe("incomplete");
    expect(edge(blocked, "laptop-vpn").status).toBeUndefined();

    const text = (await nestedRoute()).replace(
      'to = "b/os/eth"',
      'to = "spare/eth"',
    );
    const cable = edge(draw(graph(text, "query")).scene, "cable");
    expect(cable).toMatchObject({ tone: "warning" });
    expect(cable.caption?.parts.at(-1)).toMatchObject({
      text: "Off route",
      tone: "warning",
    });
  });

  it("says less about a hop whose own hops are drawn below it", async () => {
    const g = graph(await homelab(), "photos");
    const caption = (limit: number) => {
      const { parts, beside } =
        edge(draw(g, { limit }).scene, "laptop-wan").caption ?? {};
      return { beside, parts: parts?.map((p) => p.text ?? p.icon) };
    };
    expect(caption(4)).toEqual({ beside: false, parts: ["layers", "ip"] });
    expect(caption(5).parts).toBeUndefined();
    // A leaf says so, and that it is used twice.
    const uplink = edge(draw(g).scene, "home-uplink");
    expect(uplink.caption?.parts.map((p) => p.text ?? p.icon)).toEqual([
      "leaf",
      "ethernet",
      "link-2",
    ]);
  });

  it("leads from the selected hop up to its boxes", async () => {
    const g = graph(await homelab(), "photos");
    const { scene } = draw(g, { selected: hop(g, "wifi") });
    const row = edge(scene, "wifi").pins.a.y;
    for (const { id, index, box } of scene.nodes) {
      const [chosen, rest] = ["chosen", "guide"].map((name) =>
        scene.lines.find((line) => line.id === `${name} ${id}`),
      );
      // At the other boxes the first piece has no length, so that it can grow.
      const x = box.x + box.width / 2;
      const edge = box.y + box.height;
      const turn = index < 2 ? row : edge;
      expect(chosen?.tone).toBe("accent");
      expect(chosen?.points).toEqual([
        { x, y: edge },
        { x, y: turn },
      ]);
      expect(rest?.tone).toBeUndefined();
      expect(rest?.points[0]).toEqual(chosen?.points[1]);
    }
  });

  it("leads from the selected hop up to its ancestors", async () => {
    const g = graph(await homelab(), "photos");
    const { scene } = draw(g, { selected: hop(g, "wifi") });
    const realizations = scene.lines.filter((l) => l.kind === "realization");
    // wifi < laptop-wan < laptop-vpn < vpn-network < photos, drawn over the
    // lines they share a stretch with.
    expect(realizations.map((l) => l.tone === "accent")).toEqual([
      ...Array<boolean>(realizations.length - 4).fill(false),
      ...Array<boolean>(4).fill(true),
    ]);
  });

  it("always bends a connector at the same points, so that it can move", async () => {
    const text = await homelab();
    for (const g of graphs(text))
      for (let limit = 1; limit <= g.depth; limit++)
        for (const line of draw(g, { limit }).scene.lines)
          expect(line.points).toHaveLength(line.kind === "guide" ? 2 : 6);
  });

  it("shortens what does not fit, and keeps the full name in the tooltip", async () => {
    const long = "uplink-from-home-to-the-provider-in-the-next-town";
    const g = graph(
      (await homelab()).replaceAll("home-uplink", long),
      "photos",
    );
    const { scene } = draw(g);
    const uplink = scene.edges.find((e) => e.title?.includes(long));
    expect(uplink?.label).toMatch(/^uplink-.*…$/);
  });
});

describe("the whole drawing", () => {
  const areas = [
    { width: 696, height: 446 },
    { width: 952, height: 387 },
    { width: 952, height: 430 },
    { width: 1112, height: 550 },
    { width: 1592, height: 730 },
  ];
  const models: [name: string, source: () => Promise<string>][] = [
    ["Homelab", homelab],
    ["Homelab with a blocker", blockedHomelab],
    [
      "Homelab with long names",
      async () =>
        (await homelab())
          .replaceAll("home-uplink", "uplink-from-home-to-the-provider")
          .replaceAll("datacentre", "datacentre-gravelines-hall-4"),
    ],
    ["nested servers", nestedRoute],
    [
      "nested servers with warnings",
      async () =>
        (await nestedRoute())
          .replace('to = "b/os/eth"', 'to = "spare/eth"')
          .replace(
            'protocol "ip" { encapsulates = ["query"] }',
            'protocol "ip" {}',
          ),
    ],
    ["parallel cables", () => Promise.resolve(PARALLEL)],
  ];

  /** Every connection of a model, drawn to every depth in every area. */
  function* drawings(text: string) {
    for (const g of graphs(text))
      for (let limit = 1; limit <= g.depth; limit++)
        for (const area of areas)
          yield {
            ...draw(g, { limit, area }),
            where: `${g.root.entry.ref.label}, layer ${String(limit)}, ${String(area.width)}x${String(area.height)}`,
          };
  }

  function parts(edge: Parameters<typeof occupied>[0]): Box[] {
    const { name, caption, pins, head } = occupied(edge);
    return [name, ...(caption ? [caption] : []), head, ...pins];
  }

  /** Least distance between two boxes along either axis, 0 if they meet. */
  function distance(a: Box, b: Box) {
    return Math.max(
      0,
      b.x - a.x - a.width,
      a.x - b.x - b.width,
      b.y - a.y - a.height,
      a.y - b.y - b.height,
    );
  }

  /** The straight pieces of a line. */
  function pieces(points: readonly { x: number; y: number }[]): Box[] {
    return points.slice(1).map((to, i) => {
      const from = points[i] ?? to;
      return {
        x: Math.min(from.x, to.x),
        y: Math.min(from.y, to.y),
        width: Math.abs(from.x - to.x),
        height: Math.abs(from.y - to.y),
      };
    });
  }

  it.each(models)(
    "keeps names clear of arrowheads, pins and other hops: %s",
    async (_, source) => {
      for (const { scene, where } of drawings(await source()))
        for (const edge of scene.edges) {
          const { name, caption, head, pins } = occupied(edge);
          for (const part of [head, ...pins])
            expect(distance(name, part), where).toBeGreaterThan(3);
          for (const text of caption ? [name, caption] : [name])
            for (const other of scene.edges)
              if (other !== edge)
                for (const part of parts(other))
                  expect(
                    distance(text, part),
                    `${where}: ${edge.label}, ${other.label}`,
                  ).toBeGreaterThan(1);
        }
    },
  );

  it.each(models)(
    "leads connectors past names, arrowheads and pins: %s",
    async (_, source) => {
      for (const { scene, where } of drawings(await source()))
        for (const { id, kind, points } of scene.lines) {
          if (kind === "guide") continue;
          // It leaves from the lower edge of its parent's name.
          const [start] = points;
          const parent = scene.edges.find(
            ({ pins: { a, b } }) =>
              (a.x + b.x) / 2 === start?.x && a.y + TAG.height / 2 === start.y,
          );
          expect(parent, `${where}: ${id}`).toBeDefined();
          const obstacles = scene.edges.flatMap((edge) =>
            edge === parent ? parts(edge).slice(1) : parts(edge),
          );
          for (const piece of pieces(points))
            for (const part of obstacles)
              expect(distance(piece, part), `${where}: ${id}`).toBeGreaterThan(
                1,
              );
        }
    },
  );

  it.each(models)(
    "fits every port into its box, below the component's name: %s",
    async (_, source) => {
      const text = await source();
      for (const g of graphs(text))
        for (let limit = 1; limit <= g.depth; limit++)
          for (const area of areas)
            for (const { node } of layout(g.root, limit, g.keys).nodes)
              for (const { box, ports, label } of draw(g, {
                limit,
                area,
                selected: node,
              }).scene.nodes) {
                const { width, height } = box;
                const { text } = nodeLabelLayout(
                  "center",
                  label,
                  width,
                  height,
                  true,
                );
                const name = labelHangingY(text, 13) + 11;
                const tags = computePortPositions(width, height, ports).map(
                  ({ label, side, x, y }) => {
                    const tag = tagWidth(label);
                    const share = { left: 0, bottom: 0.5, top: 0.5, right: 1 };
                    return {
                      x: x - share[side] * tag,
                      y: side === "bottom" ? y - 13 : y - 6.5,
                      width: tag,
                      height: 13,
                    };
                  },
                );
                const where = `${g.root.entry.ref.label}, ${node.entry.ref.label}, ${String(area.width)}x${String(area.height)}`;
                for (const tag of tags) {
                  expect(tag.x, where).toBeGreaterThan(-0.01);
                  expect(tag.x + tag.width, where).toBeLessThan(width + 0.01);
                  expect(tag.y, where).toBeGreaterThanOrEqual(name);
                  expect(tag.y + tag.height, where).toBeLessThan(height + 0.01);
                }
                const [one, two] = tags;
                if (one && two)
                  expect(distance(one, two), where).toBeGreaterThanOrEqual(1);
              }
    },
  );
});
