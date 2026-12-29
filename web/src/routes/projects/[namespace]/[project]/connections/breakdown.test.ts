import init, { declaration_blocks } from "rhizome";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { compile_system } from "../../../../../rhizome_wasm_wrapper";
import {
  ancestry,
  breakdown,
  connectionIndex,
  matches,
  type Occurrence,
  reason,
} from "./breakdown";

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

it("links every hop to those above and below it and to the same connection elsewhere", async () => {
  const src = await readFile(
    resolve(repo, "examples/homelab/main.hcl"),
    "utf8",
  );
  const g = graph(src, "photos");
  const names = (nodes: Occurrence[]) => nodes.map((n) => n.entry.ref.label);
  expect(g.depth).toBe(5);
  expect(g.entries).toHaveLength(10);
  expect(g.blockers).toHaveLength(0);
  expect(g.checks).toHaveLength(0);
  expect(names(g.root.children)).toEqual(["vpn-network"]);
  expect(names(g.list(4))).toEqual([
    "photos",
    "vpn-network",
    "laptop-vpn",
    "laptop-wan",
    "thinkcentre-vpn",
    "thinkcentre-wan",
  ]);
  const uplinks = [...g.hops.values()].filter(
    (n) => n.entry.ref.label === "home-uplink",
  );
  expect(uplinks.map((n) => names(ancestry(n)).at(-2))).toEqual([
    "laptop-wan",
    "thinkcentre-wan",
  ]);
  for (const uplink of uplinks) expect(uplink.copies).toEqual(uplinks);
  const excerpts = declaration_blocks(src) as Map<number, string>;
  expect(excerpts.get(g.root.entry.line ?? 0)).toContain('connection "photos"');
});

it("draws the hop that is selected, by the id that it has in the diagram", async () => {
  const src = await readFile(
    resolve(repo, "examples/homelab/main.hcl"),
    "utf8",
  );
  const g = graph(src, "photos");
  for (const hop of g.hops.values()) {
    const { scene, width } = g.sheet(hop, g.depth, 900, 400);
    expect(width).toBeGreaterThanOrEqual(900);
    expect(scene.edges).toHaveLength(g.hops.size);
    const chosen = scene.edges.filter((edge) => edge.selected);
    expect(chosen.map(({ id }) => g.hops.get(id))).toEqual([hop]);
  }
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
  expect(g.root.children.every((n) => !n.onRoute)).toBe(true);
});
it("keeps all independent blockers in declaration order", () => {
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

it("finds the warnings of a connection declared outside main.hcl", () => {
  const broken = sample.replace("a/e", "a/o").replace('c/e"\n  }', 'd/o"\n  }');
  const split = broken.indexOf('system "net"');
  const result = compile_system([
    { filename: "main.hcl", content: broken.slice(0, split) },
    { filename: "net.hcl", content: broken.slice(split) },
  ]);
  const model = result.model();
  if (!model) throw new Error("no model");
  const index = connectionIndex(model);
  const root = index.find((c) => c.ref.label === "top");
  if (!root) throw new Error("Missing root");
  const g = breakdown(model, index, root, result.diagnostics());
  expect(g.checks.map((c) => c.code).sort()).toEqual(["W020", "W021"]);
});

it("explains unresolved ports even when there are hops below the blocker", () => {
  const g = graph(sample.replace("a/p", "a/q"), "top");
  expect(g.blockers).toEqual([g.root]);
  expect(reason(g, g.root.entry)).toBe("The source port has no protocol.");
  expect(g.root.children[0]?.compatible).toBeUndefined();
  const missing = graph(sample.replace('protocol "p" {}', ""), "top");
  expect(reason(missing, missing.root.entry)).toContain("undefined");
  // The wire's encapsulates list references the missing protocol too.
  expect(missing.checks.map((c) => c.code).sort()).toEqual([
    "W014",
    "W019",
    "W022",
  ]);
});

it("numbers a single route in traversal order and preserves shared occurrences", async () => {
  const g = graph(
    await readFile(resolve(repo, "examples/homelab/main.hcl"), "utf8"),
    "photos",
  );
  const vpn = g.root.children[0];
  const wan = vpn?.children[1]?.children[0];
  const other = vpn?.children[0]?.children[0];
  if (!vpn || !wan || !other) throw new Error("Missing homelab route");
  expect(g.steps(vpn).map((n) => n.reversed)).toEqual([false, true]);
  expect(g.steps(wan).map((n) => n.entry.ref.label)).toEqual([
    "ethernet",
    "home-uplink",
    "ovh-uplink",
  ]);
  expect(g.steps(wan)[1]?.parent).toBe(wan);
  expect(g.steps(other).map((n) => n.entry.ref.label)).toEqual([
    "wifi",
    "home-uplink",
    "ovh-uplink",
  ]);
});

it("does not number gaps or parallel siblings as a path", () => {
  for (const source of [
    sample.replace('from = "a/e"', 'from = "d/e"'),
    sample
      .replace('from = "c/e"', 'from = "a/e"')
      .replace('to = "c/e"', 'to = "b/e"'),
  ]) {
    const g = graph(source, "top");
    expect(g.steps(g.root).map((h) => h.reversed)).toEqual([
      undefined,
      undefined,
    ]);
  }
});
