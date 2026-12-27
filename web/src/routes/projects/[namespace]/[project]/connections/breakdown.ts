import type { ModelJS, DiagnosticJS } from "rhizome";
import {
  componentDataByKey,
  connectionDataList,
  type ConnectionData,
  type RawModelPayload,
  type PortData,
} from "../../../../../modelView";
import { keyWithinRoot } from "../../../../../modelKeys";

export interface Entry extends ConnectionData {
  id: number;
  definition: boolean;
}

// Indices in ModelJS.connections(), including definitions. Don't turn a
// reusable declaration into an extra route through every instance of it.
export function connectionIndex(model: ModelJS): Entry[] {
  const raw = model.to_js() as RawModelPayload;
  const components = raw.components ?? [];
  return connectionDataList(model).map((connection, id) => {
    let parent =
      components[raw.connections?.[id]?.from.component ?? -1]?.parent;
    while (parent?.Component !== undefined)
      parent = components[parent.Component]?.parent;
    return { ...connection, id, definition: parent?.System === undefined };
  });
}

export function matches(index: Entry[], label: string, scope: string | null) {
  const named = index.filter((c) => c.ref.label === label);
  if (scope !== null) return named.filter((c) => c.ref.scopePath === scope);
  const placed = named.filter((c) => !c.definition);
  return placed.length ? placed : named;
}

export interface ConnectionRow {
  entry: Entry;
  /** Both ends, as "laptop/vpn → router/vpn". */
  ends: string;
  /** Whether another connection has the same name in another scope. */
  scoped: boolean;
}

/** The connections as lists offer them: by name, definitions last. */
export function connectionRows(index: readonly Entry[]): ConnectionRow[] {
  const counts = new Map<string, number>();
  for (const { ref } of index)
    counts.set(ref.label, (counts.get(ref.label) ?? 0) + 1);
  return index
    .map((entry) => ({
      entry,
      ends: [
        [keyWithinRoot(entry.from), entry.from_port].join("/"),
        [keyWithinRoot(entry.to), entry.to_port].join("/"),
      ].join(" → "),
      scoped: counts.get(entry.ref.label) !== 1,
    }))
    .sort(
      (a, b) =>
        Number(a.entry.definition) - Number(b.entry.definition) ||
        a.entry.ref.label.localeCompare(b.entry.ref.label) ||
        a.entry.ref.scopePath.localeCompare(b.entry.ref.scopePath),
    );
}

// ModelJS.realization_route: each pair of places is local to this ONE
// realized_by list. In particular two children of the same host need not meet.
interface Hop {
  connection: number;
  from: number;
  to: number;
  on_route: boolean;
  compatible?: boolean;
}

interface Route {
  from: number;
  to: number;
  hops: Hop[];
}

export interface Occurrence {
  entry: Entry;
  route: Route;
  parent: Occurrence | null;
  hop: Hop | null;
  children: Occurrence[];
  copies: Occurrence[];
  depth: number;
}

export function ancestry(node: Occurrence) {
  const path = [];
  for (let n: Occurrence | null = node; n; n = n.parent) path.push(n);
  return path.reverse();
}

export function pathOf(entry: Entry) {
  return keyWithinRoot(entry.ref.scopePath + "/" + entry.ref.label);
}

export function blocker(entry: Entry) {
  return !entry.complete && !entry.blocking && !entry.isDelegation;
}

/** What is wrong with a hop's place in its route, or an empty string. */
export function warning(node: Occurrence) {
  const flags = [];
  if (node.hop?.on_route === false) flags.push("Off route");
  if (node.hop?.compatible === false) flags.push("Incompatible");
  return flags.join(" · ");
}

export function breakdown(
  model: ModelJS,
  index: Entry[],
  rootEntry: Entry,
  diagnostics: readonly DiagnosticJS[],
) {
  const keys = model.component_keys();
  const components = componentDataByKey(model);
  const ports = model.ports();
  const protocols = new Map(model.protocols().map((p) => [p.label, p]));
  const raw = model.to_js() as RawModelPayload;
  const byLine = new Map<number, Occurrence[]>();
  const portDeclarations = new Map<number, string>();
  const first = new Map<number, Occurrence>();
  const blockers: Occurrence[] = [];
  let depth = 1;

  function endpoint(entry: Entry, side: "from" | "to"): PortData | undefined {
    return components
      .get(entry[side])
      ?.ports.find((p) => p.label === entry[`${side}_port`]);
  }
  function visit(
    entry: Entry,
    parent: Occurrence | null,
    hop: Hop | null,
  ): Occurrence {
    const previous = first.get(entry.id);
    const route =
      previous?.route ?? (model.realization_route(entry.id) as Route);
    const node: Occurrence = {
      entry,
      parent,
      hop,
      route,
      depth: (parent?.depth ?? 0) + 1,
      children: [],
      copies: previous?.copies ?? [],
    };
    node.copies.push(node);
    depth = Math.max(depth, node.depth);
    // Expand shared subgraphs once. Every other use still gets its own
    // endpoints, checks and a link to the expanded occurrence.
    if (previous) return node;
    first.set(entry.id, node);
    if (blocker(entry)) blockers.push(node);
    const conn = raw.connections?.[entry.id];
    const lines = [
      entry.line,
      entry.protocol ? protocols.get(entry.protocol)?.line : undefined,
    ];
    for (const end of [conn?.from, conn?.to]) {
      if (end?.port == null) continue;
      const terminal = raw.ports?.[end.port]?.inferred_from ?? end.port;
      const port = ports[terminal];
      if (port?.line !== undefined) {
        lines.push(port.line);
        portDeclarations.set(
          port.line,
          `Port \`${port.label}\` references undefined protocol \`${port.protocol}\`.`,
        );
      }
    }
    for (const line of new Set(lines)) {
      if (line === undefined) continue;
      const rows = byLine.get(line);
      if (rows) rows.push(node);
      else byLine.set(line, [node]);
    }
    for (const child of route.hops) {
      const target = index[child.connection];
      if (target) node.children.push(visit(target, node, child));
    }
    return node;
  }
  const root = visit(rootEntry, null, null);
  // Several instances share one declaration line. W020 names absolute
  // paths and W014 names the owner, so use the selected instances' data
  // instead of displaying messages about a sibling or parsing prose.
  const seen = new Set<string>();
  const checks = diagnostics.flatMap((d) => {
    if (
      d.file !== "main.hcl" ||
      d.line === undefined ||
      !["W008", "W009", "W014", "W019", "W020", "W021", "W022"].includes(d.code)
    )
      return [];
    const { line, code } = d;
    const affected = byLine.get(line) ?? [];
    const node = affected[0];
    const key = JSON.stringify([
      line,
      code,
      code === "W020" || code === "W014" ? null : d.message,
    ]);
    if (!node || seen.has(key)) return [];
    seen.add(key);
    if (code === "W020") {
      return affected.flatMap((item) => {
        const missing = item.children.filter((c) => !c.hop?.on_route);
        if (!missing.length) return [];
        const ends = `\`${item.entry.from}\` and \`${item.entry.to}\``;
        const message =
          missing.length === item.children.length
            ? `The hops of \`${pathOf(item.entry)}\` leave a gap between ${ends}.`
            : `No route between ${ends} uses ${missing.map((c) => `\`${pathOf(c.entry)}\``).join(", ")}.`;
        return [{ node: item, code, line, message }];
      });
    }
    return [
      {
        node,
        code,
        line,
        message:
          code === "W014"
            ? (portDeclarations.get(line) ?? d.message)
            : d.message,
      },
    ];
  });
  return {
    root,
    entries: [...first.values()],
    blockers,
    depth,
    checks,
    keys,
    components,
    protocols,
    endpoint,
  };
}

export type Breakdown = ReturnType<typeof breakdown>;

export function reason(graph: Breakdown, entry: Entry): string {
  const a = graph.endpoint(entry, "from")?.protocol;
  const b = graph.endpoint(entry, "to")?.protocol;
  if (entry.protocol)
    return `\`${entry.protocol}\` is not a leaf and this connection has no realizing hops.`;
  if (!a && !b) return "Neither port has a protocol.";
  if (!a || !b)
    return `The ${a ? "destination" : "source"} port has no protocol.`;
  if (a !== b)
    return `The ports use different protocols (\`${a}\` and \`${b}\`).`;
  return `Both ports name \`${a}\`, but the protocol is undefined.`;
}
