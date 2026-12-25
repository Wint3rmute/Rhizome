import init, { declaration_blocks } from "rhizome";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { compile_system } from "../../../../../rhizome_wasm_wrapper";
import { breakdown, connectionIndex, matches, reason } from "./breakdown";
import { clearRun, layout, routeList } from "./routeLayout";

const repo = resolve(__dirname, "../../../../../../..");
beforeAll(async () => {
  await init({
    module_or_path: await readFile(
      resolve(repo, "crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm"),
    ),
  });
});

function graph(text: string, name: string) {
  const result = compile_system([{ filename: "main.hcl", content: text }]);
  const model = result.model();
  if (!model)
    throw new Error(
      result
        .diagnostics()
        .map((d) => d.message)
        .join(", "),
    );
  const index = connectionIndex(model);
  const root = index.find((c) => c.ref.label === name);
  if (!root) throw new Error("Missing root");
  return breakdown(model, index, root, result.diagnostics());
}

it("lays out the real VPN by route, including both visits to each shared uplink", async () => {
  const src = await readFile(
    resolve(repo, "examples/homelab/main.hcl"),
    "utf8",
  );
  const g = graph(src, "photos");
  const drawing = layout(g.root, g.depth, g.keys);
  expect(g.depth).toBe(5);
  expect(g.entries).toHaveLength(10);
  expect(g.blockers).toHaveLength(0);
  expect(g.checks).toHaveLength(0);
  expect(drawing.columns.map((c) => c.split("/").at(-1))).toEqual([
    "laptop",
    "router",
    "internet",
    "ovh",
    "internet",
    "router",
    "thinkcentre",
  ]);
  const shared = drawing.nodes.filter(
    (n) => n.entry.ref.label === "home-uplink",
  );
  expect(shared.map((n) => n.from > n.to)).toEqual([false, true]);
  expect(shared[0]?.entry).toBe(shared[1]?.entry);
  expect(layout(g.root, 2, g.keys).nodes).toHaveLength(2);
  expect(routeList(g.root, 4).map((n) => n.entry.ref.label)).toEqual([
    "photos",
    "vpn-network",
    "laptop-vpn",
    "laptop-wan",
    "thinkcentre-vpn",
    "thinkcentre-wan",
  ]);
  const excerpts = declaration_blocks(src) as Map<number, string>;
  expect(excerpts.get(g.root.entry.line ?? 0)).toContain('connection "photos"');
});

const sample = `protocol "p" {}
protocol "wire" {
  leaf = true
  encapsulates = ["p"]
}
protocol "other" { leaf = true }
component "box" {
  leaf = true
  port "p" { protocol = "p" }
  port "e" { protocol = "wire" }
  port "o" { protocol = "other" }
  port "q" {}
}
system "net" {
  instance "a" { source = "box" }
  instance "b" { source = "box" }
  instance "c" { source = "box" }
  instance "d" { source = "box" }
  connection "top" {
    from = "a/p"
    to = "b/p"
    realized_by = ["first", "second"]
  }
  connection "first" {
    from = "c/e"
    to = "b/e"
  }
  connection "second" {
    from = "a/e"
    to = "c/e"
  }
}`;

it("keeps a disconnected route and a carrier warning separate from completeness", () => {
  const g = graph(
    sample.replace("a/e", "a/o").replace('c/e"\n  }', 'd/o"\n  }'),
    "top",
  );
  expect(g.root.entry.complete).toBe(true);
  expect(g.checks.map((c) => c.code).sort()).toEqual(["W020", "W021"]);
  expect(g.root.children.every((n) => !n.hop?.on_route)).toBe(true);
});
it("separates parallel links and keeps all independent blockers in declaration order", () => {
  const g = graph(
    sample
      .replace("c/e", "a/p")
      .replace("b/e", "b/p")
      .replace("c/e", "b/q")
      .replace("a/e", "a/q"),
    "top",
  );
  expect(g.blockers.map((n) => n.entry.ref.label)).toEqual(["first", "second"]);
  expect(g.checks.map((c) => c.code)).toEqual(["W019", "W019", "W019"]);
  expect(new Set(layout(g.root, 2, g.keys).nodes.map((n) => n.row)).size).toBe(
    3,
  );
});

function route(...edges: string[]) {
  const label = (edge: string, i: number) => `"${edge}${String(i)}"`;
  const src =
    sample.slice(0, sample.indexOf("    realized_by")) +
    `    realized_by = [${edges.map(label).join(", ")}]
  }
  ${edges
    .map(
      (edge, i) => `connection ${label(edge, i)} {
    from = "${edge.charAt(0)}/e"
    to = "${edge.charAt(1)}/e"
  }`,
    )
    .join("\n")}
}`;
  const g = graph(src, "top");
  return layout(g.root, g.depth, g.keys);
}

it.each(["parallel", "off route"])(
  "gives a nested local hop two columns with a %s cable",
  async (kind) => {
    const src = await readFile(
      resolve(repo, "web/e2e/nested-route.hcl"),
      "utf8",
    );
    const g = graph(
      kind === "parallel"
        ? src
        : src.replace('to = "b/os/eth"', 'to = "spare/eth"'),
      "query",
    );
    const drawing = layout(g.root, g.depth, g.keys);
    expect(drawing.nodes).toHaveLength(5);
    expect(drawing.nodes.every((n) => n.from !== n.to)).toBe(true);
    expect(
      drawing.nodes.find((n) => n.entry.ref.label === "inside"),
    ).toMatchObject({ from: 0, to: 1 });
    expect(drawing.columns.slice(0, 2)).toEqual(["cluster/a", "cluster/a"]);
    expect(drawing.columns.at(-1)).toBe("cluster/b");
    expect(g.checks.some((c) => c.code === "W020")).toBe(kind === "off route");
  },
);

it("keeps three parallel cables in separate rows between the same two places", () => {
  const { columns, nodes } = route("ab", "ab", "ab");
  expect(columns).toEqual(["net/a", "net/b"]);
  expect(nodes.slice(1).map((n) => [n.from, n.to, n.row])).toEqual([
    [0, 1, 1],
    [0, 1, 2],
    [0, 1, 3],
  ]);
});

it("does not turn a parallel leg within a longer route into a return trip", () => {
  const { columns, nodes } = route("ac", "cd", "dc", "cd", "db");
  expect(columns).toEqual(["net/a", "net/c", "net/d", "net/b"]);
  expect(
    nodes
      .filter((n) => n.entry.ref.label.startsWith("dc"))
      .map((n) => [n.from, n.to]),
  ).toEqual([[2, 1]]);
});

it("extends the destination guide to the lower of two parallel paths", () => {
  const drawing = route("ac", "cb", "ad", "db");
  expect(drawing.rows).toBe(3);
  expect(drawing.lastRows.at(-1)).toBe(2);
});

it("keeps local hops beside their junction on parallel paths, including the destination", () => {
  const { columns, nodes } = route("ac", "cb", "ab", "cc", "bb");
  expect(columns).toEqual(["net/a", "net/c", "net/c", "net/b", "net/b"]);
  const local = nodes.filter(
    (n) => n.node.hop && n.node.hop.from === n.node.hop.to,
  );
  expect(local.map((n) => [n.from, n.to])).toEqual([
    [1, 2],
    [3, 4],
  ]);
});

it("draws an internal hop forward between consecutive visits to a component", () => {
  const { columns, nodes } = route("ac", "cc", "cb");
  expect(columns).toEqual(["net/a", "net/c", "net/c", "net/b"]);
  expect(nodes[2]).toMatchObject({ from: 1, to: 2 });
});

it.each([
  ["cd", "dc"],
  ["dc", "cd"],
])(
  "takes the outbound gateway detour before its return (%s, %s)",
  (one, two) => {
    const { columns, nodes } = route("ac", "cb", one, two);
    expect(columns).toEqual(["net/a", "net/c", "net/d", "net/c", "net/b"]);
    expect(nodes.slice(1).map((n) => n.entry.ref.label.slice(0, 2))).toEqual([
      "ac",
      "cd",
      "dc",
      "cb",
    ]);
    expect(nodes.slice(1).every((n) => n.from < n.to)).toBe(true);
  },
);

it("runs a connector beside the hop above its target, not past an unrelated route", () => {
  const unrelated = { cx: 198, width: 200 };
  const above = { cx: 1275, width: 200 };
  expect(clearRun([unrelated], 1275, 1275)).toBe(1275);
  expect(clearRun([unrelated, above], 1275, 1275)).toBe(1161);
  // A hop further down already has a run there: take the other side.
  expect(clearRun([unrelated, above], 1275, 1275, [1155])).toBe(1389);
});

it("squeezes a connector in beside a long name instead of leading it around the hop", () => {
  // A name, the pins at both ends and an arrowhead on the right.
  const hop = [
    { cx: 100, width: 67 },
    { cx: 45, width: 7 },
    { cx: 155, width: 7 },
    { cx: 147.5, width: 8 },
  ];
  expect(clearRun(hop, 100, 100)).toBe(27.5);
  expect(clearRun(hop, 100, 100, [], [6])).toBe(58.5);
  // The arrowhead of a hop the other way leaves even less room.
  const back = [...hop, { cx: 52.5, width: 8 }];
  expect(clearRun(back, 100, 100, [], [6])).toBe(33.5);
  expect(clearRun(back, 100, 100, [], [6, 3])).toBe(138.5);
});

it("disambiguates placed copies and scopes warnings to the chosen route", () => {
  const text =
    sample
      .replace('system "net"', 'component "unit"')
      .replace('to = "c/e"', 'to = "d/e"') +
    `
system "net" {
  instance "east" { source = "unit" }
  instance "west" { source = "unit" }
}`;
  const result = compile_system([{ filename: "main.hcl", content: text }]);
  const model = result.model();
  if (!model)
    throw new Error(
      result
        .diagnostics()
        .map((d) => d.message)
        .join(", "),
    );
  const index = connectionIndex(model);
  expect(matches(index, "top", null).map((c) => c.ref.scopePath)).toEqual([
    "net/east",
    "net/west",
  ]);
  const root = matches(index, "top", "net/west")[0];
  if (!root) throw new Error("Missing instance");
  const g = breakdown(model, index, root, result.diagnostics());
  expect(g.checks.map((c) => c.code)).toEqual(["W020"]);
  expect(g.checks[0]?.message).toContain("net/west/a");
});

it("explains unresolved ports even when there are hops below the blocker", () => {
  const g = graph(sample.replace("a/p", "a/q"), "top");
  expect(g.blockers).toEqual([g.root]);
  expect(reason(g, g.root.entry)).toBe("The source port has no protocol.");
  expect(g.root.children[0]?.hop?.compatible).toBeUndefined();
  const missing = graph(sample.replace('protocol "p" {}', ""), "top");
  expect(reason(missing, missing.root.entry)).toContain("undefined");
  // The wire's encapsulates list references the missing protocol too.
  expect(missing.checks.map((c) => c.code).sort()).toEqual([
    "W014",
    "W019",
    "W022",
  ]);
});
