import type { Occurrence } from "./breakdown";

interface Column {
  place: number;
}
interface Span {
  node: Occurrence;
  from: Column;
  to: Column;
}

// Hierholzer's algorithm can turn three parallel paths into A-B-A-B.
// A real detour (A-C-D-C-B) finishes before its enclosing route continues:
// visits to two different junctions never interleave. Reject crossing return
// intervals so alternatives share columns instead of implying a round trip.
function singleWalk(node: Occurrence, adjacent: Map<number, Occurrence[]>) {
  if (!node.children.every((c) => c.hop?.on_route)) return;
  const { from, to } = node.route;
  const choices = new Map<number, Occurrence[]>();
  for (const [at, edges] of adjacent) {
    const endpoint = from !== to && (at === from || at === to);
    if (edges.length % 2 !== (endpoint ? 1 : 0)) return;
    // The route may use a link in either direction. At a detour prefer
    // the declared outbound leg, keeping declaration order for ties.
    choices.set(
      at,
      [
        ...edges.filter((c) => c.hop?.from === at),
        ...edges.filter((c) => c.hop?.from !== at),
      ].reverse(),
    );
  }
  const used = new Set<Occurrence>();
  const stack: { at: number; via?: Occurrence }[] = [{ at: from }];
  const walk: typeof stack = [];
  while (stack.length) {
    const step = stack.at(-1);
    if (!step) break;
    const edge = choices.get(step.at)?.pop();
    if (!edge?.hop) {
      stack.pop();
      walk.push(step);
    } else if (!used.has(edge)) {
      used.add(edge);
      stack.push({
        at: edge.hop.from === step.at ? edge.hop.to : edge.hop.from,
        via: edge,
      });
    }
  }
  if (used.size !== node.children.length || walk[0]?.at !== to) return;
  walk.reverse();
  const last = new Map(walk.map(({ at }, i) => [at, i]));
  const returns: number[] = [];
  for (const [i, { at }] of walk.entries()) {
    const end = last.get(at) ?? i;
    const outer = returns.at(-1);
    if (outer !== undefined && end > outer) return;
    if (i === outer) returns.pop();
    else if (end > i && end !== outer) returns.push(end);
  }
  return walk;
}

function adjacency(node: Occurrence) {
  const adjacent = new Map<number, Occurrence[]>();
  function add(id: number, child: Occurrence) {
    const edges = adjacent.get(id);
    if (edges) edges.push(child);
    else adjacent.set(id, [child]);
  }
  for (const child of node.children) {
    if (!child.hop) continue;
    add(child.hop.from, child);
    add(child.hop.to, child);
  }
  return adjacent;
}

// Keep each subtree together on narrow screens. Read each walk from its
// own source, even when its parent is drawn right-to-left. Parallel and
// disconnected siblings have no single walk, so retain declaration order.
export function routeList(root: Occurrence, limit: number) {
  const nodes: Occurrence[] = [];
  function visit(node: Occurrence) {
    nodes.push(node);
    if (node.depth >= limit || !node.children.length) return;
    const walk = singleWalk(node, adjacency(node));
    if (walk) {
      for (const { via } of walk) if (via) visit(via);
    } else {
      for (const child of node.children) visit(child);
    }
  }
  visit(root);
  return nodes;
}

function arrange(
  span: Span,
  reversed: boolean,
): { inside: Column[]; spans: Span[] } {
  const { node, from, to } = span;
  const start = reversed ? node.route.to : node.route.from;
  const end = reversed ? node.route.from : node.route.to;
  const left = reversed ? to : from,
    right = reversed ? from : to;
  const adjacent = adjacency(node);
  const inside: Column[] = [];
  const spans: Span[] = [];
  const walk = singleWalk(node, adjacent);
  if (walk) {
    let prev = from;
    for (const { at, via } of walk) {
      if (!via?.hop) continue;
      const next =
        spans.length + 1 === node.children.length ? to : { place: at };
      if (next !== to) inside.push(next);
      // A hop internal to a place arrives at the same place it left.
      const forward = via.hop.to === at;
      spans.push({
        node: via,
        from: forward ? prev : next,
        to: forward ? next : prev,
      });
      prev = next;
    }
    if (reversed) inside.reverse();
    return { inside, spans };
  }

  // Parallel or disconnected paths share junction columns and use separate lanes.
  const columns = new Map<number, Column>([
    [start, left],
    [end, right],
  ]);
  function place(v: number) {
    const existing = columns.get(v);
    if (existing) return existing;
    const col = { place: v };
    columns.set(v, col);
    inside.push(col);
    return col;
  }
  // Visit the source side first, leaving the destination at the far end.
  const seen = new Set<number>([end]);
  for (const seed of [start, ...adjacent.keys()]) {
    const pending = [seed];
    while (pending.length) {
      const id = pending.pop();
      if (id === undefined || seen.has(id)) continue;
      seen.add(id);
      place(id);
      for (const child of adjacent.get(id) ?? []) {
        if (child.hop)
          pending.push(child.hop.from === id ? child.hop.to : child.hop.from);
      }
    }
  }
  // A column may display an enclosing server while this route joins at
  // the OS inside it. Resolve both ends in this route before comparing
  // columns. The display label cannot identify a local junction.
  const extra = new Map<Column, Column>();
  for (const child of node.children) {
    if (!child.hop) continue;
    let a = place(child.hop.from);
    let b = place(child.hop.to);
    if (a === b) {
      const copy = extra.get(a) ?? { place: a.place };
      extra.set(a, copy);
      if ((a === right) !== reversed) a = copy;
      else b = copy;
    }
    spans.push({ node: child, from: a, to: b });
  }
  // Keep the duplicate adjacent to its junction and inside the parent.
  const expanded: Column[] = [];
  for (const col of [left, ...inside, right]) {
    if (col !== left && col !== right) expanded.push(col);
    const copy = extra.get(col);
    if (copy) expanded.push(copy);
  }
  return { inside: expanded, spans };
}

/** Where a connector can run down past the hops in between: straight above
 * its target or below its parent if nothing is in the way, else beside the
 * hop closest to the target, as far from it as the first of `gaps` that
 * leaves room on both sides. Runs along `taken` belong to other connectors. */
export function clearRun(
  between: readonly { cx: number; width: number }[],
  target: number,
  parent: number,
  taken: readonly number[] = [],
  gaps: readonly number[] = [12],
): number {
  const clear = (x: number, gap: number) =>
    between.every((s) => Math.abs(x - s.cx) >= s.width / 2 + gap);
  const beside = between
    .flatMap((s) =>
      [-1, 1].map((side) =>
        gaps.map((gap) => ({
          x: s.cx + side * (s.width / 2 + gap + 2),
          gap,
        })),
      ),
    )
    .sort(
      ([a], [b]) =>
        Math.abs((a?.x ?? 0) - target) - Math.abs((b?.x ?? 0) - target),
    )
    .flatMap((runs) => runs.find(({ x, gap }) => clear(x, gap))?.x ?? []);
  const runs = [
    ...[target, parent].filter((x) => clear(x, Math.min(...gaps))),
    ...beside,
  ];
  return (
    runs.find(
      (x) => x === target || taken.every((run) => Math.abs(x - run) >= 12),
    ) ??
    runs[0] ??
    36
  );
}

interface Placed {
  node: Occurrence;
  entry: Occurrence["entry"];
  from: number;
  to: number;
  row: number;
}

export function layout(
  root: Occurrence,
  limit: number,
  keys: readonly string[],
) {
  const first = { place: root.route.from },
    last = { place: root.route.to };
  const columns = [first, last];
  // The same with fewer layers, as far as they go.
  const inOrderOfUse = [first, last];
  let layer: Span[] = [{ node: root, from: first, to: last }];
  const levels: Span[][] = [];
  // Insert intermediate places only within the span of their own parent.
  // An endpoint may be the whole host one level below an application.
  while (layer.length) {
    levels.push(layer);
    const next: Span[] = [];
    const order = new Map(columns.map((c, i) => [c, i]));
    for (const span of layer) {
      const { node, from, to } = span;
      if (node.depth >= limit || !node.children.length) continue;
      for (const [col, place] of [
        [from, node.route.from],
        [to, node.route.to],
      ] as const) {
        if (keys[col.place]?.startsWith((keys[place] ?? "") + "/"))
          col.place = place;
      }
      const reversed = (order.get(from) ?? 0) > (order.get(to) ?? 0);
      const { inside, spans } = arrange(span, reversed);
      if (inside.length)
        columns.splice(columns.indexOf(reversed ? from : to), 0, ...inside);
      inOrderOfUse.push(...inside);
      next.push(...spans);
    }
    layer = next;
  }
  const positions = new Map(columns.map((col, i) => [col, i]));
  const nodes: Placed[] = [];
  const lastRows = columns.map(() => 0);
  let row = 0;
  for (const level of levels) {
    const sorted = level
      .map(({ node, from, to }) => ({
        node,
        entry: node.entry,
        from: positions.get(from) ?? 0,
        to: positions.get(to) ?? 0,
      }))
      .sort(
        (a, b) =>
          Math.min(a.from, a.to) - Math.min(b.from, b.to) ||
          Math.abs(b.to - b.from) - Math.abs(a.to - a.from),
      );
    const ends: number[] = [];
    for (const item of sorted) {
      const x = Math.min(item.from, item.to);
      let lane = ends.findIndex((end) => end <= x);
      if (lane === -1) lane = ends.length;
      ends[lane] = Math.max(item.from, item.to);
      nodes.push({ ...item, row: row + lane });
      // Items are ordered by column, not by lane. A later item can end
      // above an earlier one at the same junction.
      for (const col of [item.from, item.to])
        lastRows[col] = Math.max(lastRows[col] ?? 0, row + lane);
    }
    row += ends.length;
  }
  return {
    nodes,
    lastRows,
    columns: columns.map((c) => keys[c.place] ?? String(c.place)),
    /** How many earlier columns show the same place. */
    visits: columns.map(
      (c) =>
        inOrderOfUse
          .slice(0, inOrderOfUse.indexOf(c))
          .filter((other) => other.place === c.place).length,
    ),
    rows: row,
  };
}
