// Where everything in a scene goes. Rust works that out (`rhizome-render`), for
// this app and for `rhizome render` alike. Here each place is put next to what
// is drawn there.
import {
  draw_scene,
  type DrawnEdge as EdgePlace,
  type DrawnLine as LinePlace,
  type DrawnNode as NodePlace,
  type DrawnPort as PortPlace,
  note_bounds,
} from "rhizome";
import type { Box } from "./geometry";
import type {
  DiagramEdge,
  DiagramLine,
  DiagramNode,
  DiagramPort,
  DiagramScene,
} from "./scene";

export interface DrawnPort extends Omit<PortPlace, "index" | "edges"> {
  port: DiagramPort;
  /** The connections that use it. */
  edges: DiagramEdge[];
}

export interface DrawnNode extends Omit<NodePlace, "ports"> {
  node: DiagramNode;
  ports: DrawnPort[];
}

export interface DrawnLine extends LinePlace {
  line: DiagramLine;
}

export interface DrawnEdge extends EdgePlace {
  edge: DiagramEdge;
}

export interface Drawing {
  nodes: DrawnNode[];
  lines: DrawnLine[];
  /** Those whose two boxes are in the scene. */
  edges: DrawnEdge[];
}

// A scene never changes, so its drawing doesn't either. The canvas, the thread
// pins and a transition ask for the same one.
const drawings = new WeakMap<DiagramScene, Drawing>();

export function drawingOf(scene: DiagramScene): Drawing {
  let drawing = drawings.get(scene);
  if (!drawing) {
    drawing = draw(scene);
    drawings.set(scene, drawing);
  }
  return drawing;
}

function draw({ nodes, lines = [], edges }: DiagramScene): Drawing {
  // The canvas reads the notes one by one, when their text changes.
  const places = draw_scene({ nodes, lines, edges, notes: [] });
  return {
    nodes: join(nodes, places.nodes, (node, { label, ports }) => ({
      node,
      label,
      ports: ports.flatMap(({ index, edges: users, ...place }) => {
        const port = node.ports[index];
        const using = users.flatMap((user) => edges[user] ?? []);
        return port ? [{ ...place, port, edges: using }] : [];
      }),
    })),
    lines: join(lines, places.lines, (line, place) => ({ line, ...place })),
    edges: join(edges, places.edges, (edge, place) => ({ edge, ...place })),
  };
}

/** Pairs each thing with its place, and leaves out what has none. */
function join<T, P, D>(
  things: readonly T[],
  places: readonly (P | null)[],
  pair: (thing: T, place: P) => D,
): D[] {
  return things.flatMap((thing, i) => {
    const place = places[i];
    return place ? [pair(thing, place)] : [];
  });
}

/**
 * How solid a port of `node` is. While a transition fades something, a port
 * that the view shows fades with its box and by itself, and any other with the
 * connections that use it, as strong as the strongest of them.
 */
export function portOpacity(
  node: DiagramNode,
  { port, edges }: DrawnPort,
): number {
  const shown = port.visible ? [port] : edges;
  const own = Math.max(...shown.map(({ opacity }) => opacity ?? 1));
  return (node.opacity ?? 1) * own;
}

/** The area of a note, to frame it and to grab it by. */
export function noteBounds(note: {
  text: string;
  x: number;
  y: number;
  scale?: number;
}): Box {
  return note_bounds(note.text, note.x, note.y, note.scale ?? 1);
}
