import init from "rhizome";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { compile_system } from "../../../../../rhizome_wasm_wrapper";
import { labelHangingY, nodeLabelLayout, type Box } from "../modeling/geometry";
import { breakdown, connectionIndex, type Breakdown } from "./breakdown";
import {
  connector,
  fitFrame,
  measure,
  occupied,
  paintOrder,
  portTags,
  shorten,
  spansOf,
  type Span,
} from "./drawing";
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

describe("fitFrame", () => {
  // The Homelab route: seven places, five layers, "home-uplink" on one span.
  const route = { columns: 7, rows: 5, pitch: 108, name: 90 };

  it.each([
    [952, 430], // 1280x720 window beside the list
    [952, 397], // the same, above a list of blockers
    [1038, 478], // 1366x768
    [1112, 550], // 1440x900
    [1592, 730], // 1920x1080
  ])("shows the Homelab route in a %sx%s area without scrolling", (w, h) => {
    const frame = fitFrame({ width: w, height: h }, route);
    expect(frame.width * frame.zoom).toBeLessThanOrEqual(w);
    expect(frame.height * frame.zoom).toBeLessThanOrEqual(h);
  });

  it("keeps boxes and rows on the diagram grid, on whole pixels", () => {
    for (let width = 600; width <= 2400; width += 37) {
      const frame = fitFrame({ width, height: width / 2 }, route);
      for (const length of [frame.pitch, frame.rowPitch, frame.box.width])
        expect(length % 10).toBe(0);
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
    expect(frame.width * frame.zoom).toBeGreaterThan(640);
    expect(frame.height * frame.zoom).toBeGreaterThan(200);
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

describe("shorten", () => {
  it("leaves a name that fits and marks one that does not", () => {
    expect(shorten("cable", 27, 9)).toBe("cable");
    expect(shorten("cable-in-the-wall", 54, 9)).toBe("cable-in-…");
  });

  it("can keep the end, where a nested port has its name", () => {
    expect(shorten("caddy/admin/http", 54, 9, "end")).toBe("…dmin/http");
  });
});

describe("portTags", () => {
  const box = { width: 100, height: 100 };

  /** The ports on every box while the nth hop called `label` is selected. */
  function ports(g: Breakdown, label: string, nth = 0, size = box) {
    const drawing = layout(g.root, g.depth, g.keys);
    const selected = drawing.nodes.filter((n) => n.entry.ref.label === label)[
      nth
    ];
    if (!selected) throw new Error(`Missing ${label}`);
    return portTags(drawing, selected.node, size).map((tags) =>
      tags.map((t) => `${t.label} ${t.side}`),
    );
  }
  it("names the ports of the selected layer, with the path of a nested one", async () => {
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

  it("shows only the selected hop's port at its ends, and both ports elsewhere", async () => {
    const g = graph(await homelab(), "photos");
    const out = ports(g, "home-uplink", 0);
    expect(out.slice(0, 4)).toEqual([
      ["wifi bottom"],
      ["wan bottom"],
      ["home bottom"],
      ["eth bottom"],
    ]);
    // On the way back the same places are passed in the other order.
    expect(out[4]).toEqual(["datacentre left", "home right"]);
    expect(out[5]).toEqual(["wan left", "eth right"]);
    const back = ports(g, "home-uplink", 1);
    expect(back[1]).toEqual(["wifi left", "wan right"]);
    expect(back[2]).toEqual(["home left", "datacentre right"]);
    expect(back[4]).toEqual(["home bottom"]);
    expect(back[5]).toEqual(["wan bottom"]);
  });

  it("raises one of two ports that do not fit side by side", async () => {
    const g = graph(await homelab(), "photos");
    const drawing = layout(g.root, g.depth, g.keys);
    const ethernet = drawing.nodes.find(
      (n) => n.entry.ref.label === "ethernet",
    );
    if (!ethernet) throw new Error("Missing ethernet");
    const narrow = { width: 90, height: 90 };
    const tags = portTags(drawing, ethernet.node, narrow);
    const [home, datacentre] = tags[2] ?? [];
    expect(home?.y).toBeLessThan((datacentre?.y ?? 0) - 13);
    const [wifi, wan] = tags[1] ?? [];
    expect(wifi?.y).toBe(wan?.y);
    // A low box has no second line for them.
    expect(ports(g, "ethernet", 0, { width: 90, height: 70 })[2]).toEqual([
      "home bottom",
    ]);
  });

  it("follows the selected hop between parallel cables", () => {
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
    const blocked = (await homelab()).replace(
      'realized_by  = ["thinkcentre-wan"]',
      "",
    );
    expect(needs(graph(blocked, "thinkcentre-vpn")).pitch).toBeCloseTo(141);
    // A leaf, its protocol and a warning are wider than the name "cable-1".
    expect(needs(graph(PARALLEL, "link")).pitch).toBeCloseTo(85.8);
    const unfit = PARALLEL.replace('encapsulates = ["ip"]', "");
    expect(needs(graph(unfit, "link")).pitch).toBeCloseTo(122.6);
  });

  it("makes a box as wide as the ports it may show", async () => {
    // Single letters for names, but ports of the systems inside.
    expect(needs(graph(await nestedRoute(), "query")).name).toBeCloseTo(51.2);
  });
});

describe("paintOrder", () => {
  it("draws the selected hop last, after its other visits", async () => {
    const g = graph(await homelab(), "photos");
    const { nodes } = layout(g.root, g.depth, g.keys);
    const uplinks = nodes.filter((n) => n.entry.ref.label === "home-uplink");
    const [first, second] = uplinks;
    if (!first || !second) throw new Error("Missing an uplink");
    expect(paintOrder(nodes, second.node).slice(-2)).toEqual([first, second]);
    expect(paintOrder(nodes, first.node).slice(-2)).toEqual([second, first]);
    expect(paintOrder(nodes, first.node)).toHaveLength(nodes.length);
  });

  it("draws a hop with a warning over one without", async () => {
    const g = graph(
      (await nestedRoute()).replace('to = "b/os/eth"', 'to = "spare/eth"'),
      "query",
    );
    const { nodes } = layout(g.root, g.depth, g.keys);
    expect(
      paintOrder(nodes, g.root)
        .slice(-2)
        .map((n) => n.entry.ref.label),
    ).toEqual(["cable", "query"]);
  });
});

describe("the whole drawing", () => {
  const areas = [
    { width: 696, height: 446 },
    { width: 952, height: 397 },
    { width: 952, height: 430 },
    { width: 1112, height: 550 },
    { width: 1592, height: 730 },
  ];
  const models: [name: string, source: () => Promise<string>][] = [
    ["Homelab", homelab],
    [
      "Homelab with a blocker",
      async () =>
        (await homelab()).replace('realized_by  = ["thinkcentre-wan"]', ""),
    ],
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
        for (const area of areas) {
          const drawing = layout(g.root, limit, g.keys);
          const frame = fitFrame(area, measure(drawing, limit));
          yield {
            drawing,
            frame,
            spans: spansOf(drawing, frame, limit),
            where: `${g.root.entry.ref.label}, layer ${String(limit)}, ${String(area.width)}x${String(area.height)}`,
          };
        }
  }

  function parts(span: Span): Box[] {
    const { name, note, pins, head } = occupied(span);
    return [name, ...(note ? [note] : []), head, ...pins];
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

  /** The straight pieces of a connector, its rounded corners made square. */
  function pieces(path: string): Box[] {
    const points: { x: number; y: number }[] = [];
    for (const [, command, args = ""] of path.matchAll(/([MLA])([^MLA]*)/g)) {
      const [x = 0, y = 0] = args.trim().split(/[ ,]+/).slice(-2).map(Number);
      const [before, at] = points.slice(-2);
      if (command === "A" && before && at)
        points.push(before.x === at.x ? { x: at.x, y } : { x, y: at.y });
      points.push({ x, y });
    }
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
      for (const { spans, where } of drawings(await source()))
        for (const span of spans) {
          const { name, note, head, pins } = occupied(span);
          for (const part of [head, ...pins])
            expect(distance(name, part), where).toBeGreaterThan(3);
          for (const text of note ? [name, note] : [name])
            for (const other of spans)
              if (other !== span)
                for (const part of parts(other))
                  expect(
                    distance(text, part),
                    `${where}: ${span.label}, ${other.label}`,
                  ).toBeGreaterThan(1);
        }
    },
  );

  it.each(models)(
    "leads connectors past names, arrowheads and pins: %s",
    async (_, source) => {
      for (const { frame, spans, where } of drawings(await source()))
        for (const span of spans) {
          const parent = spans.find((s) => s.node === span.node.parent);
          if (!parent) continue;
          // It leaves from the lower edge of its parent's name.
          const obstacles = spans.flatMap((s) =>
            s === parent ? parts(s).slice(1) : parts(s),
          );
          for (const piece of pieces(connector(frame, spans, parent, span)))
            for (const part of obstacles)
              expect(
                distance(piece, part),
                `${where}: ${parent.label} to ${span.label}`,
              ).toBeGreaterThan(1);
        }
    },
  );

  it.each(models)(
    "fits every port into its box, below the component's name: %s",
    async (_, source) => {
      for (const { drawing, frame, spans, where } of drawings(await source()))
        for (const { node } of spans)
          for (const tags of portTags(drawing, node, frame.box)) {
            const { text } = nodeLabelLayout(
              "center",
              "name",
              frame.box.width,
              frame.box.height,
              true,
            );
            const name = labelHangingY(text, 13) + 11;
            const boxes = tags.map(({ label, side, x, y }) => {
              const width = label.length * 5.4 + 8;
              const share = { left: 0, bottom: 0.5, top: 0.5, right: 1 }[side];
              return {
                x: x - share * width,
                y: side === "bottom" ? y - 13 : y - 6.5,
                width,
                height: 13,
              };
            });
            for (const { x, y, width } of boxes) {
              expect(x, where).toBeGreaterThan(-0.01);
              expect(x + width, where).toBeLessThan(frame.box.width + 0.01);
              expect(y, where).toBeGreaterThanOrEqual(name);
            }
            const [one, two] = boxes;
            if (one && two)
              expect(distance(one, two), where).toBeGreaterThanOrEqual(1);
          }
    },
  );
});
