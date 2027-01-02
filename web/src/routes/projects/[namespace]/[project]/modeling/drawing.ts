// Where everything in a scene goes. Rust works that out (`rhizome-render`), for
// this app and for `rhizome render` alike. Here each place is put next to what
// is drawn there.
import {
  draw_note,
  draw_scene,
  type DrawnEdge as EdgePlace,
  type DrawnLine as LinePlace,
  type DrawnNode as NodePlace,
  type DrawnPort as PortPlace,
  type NoteDrawing,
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
  // Notes have a drawing of their own (`noteDrawing`).
  const places = draw_scene({ nodes, lines, edges, notes: [] });
  return {
    nodes: join(nodes, places.nodes, (node, { ports, ...layout }) => ({
      node,
      ...layout,
      ports: ports.flatMap(({ index, edges: users, ...place }) => {
        const port = node.ports[index];
        const using = users.flatMap((user) => edges[user] ?? []);
        return port ? [{ ...place, port, edges: using }] : [];
      }),
    })),
    lines: join(lines, places.lines, (line, place) => ({
      line,
      ...place,
      path: line.tweenPath?.(place.path) ?? place.path,
    })),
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

// What is drawn for a note depends on its text alone, so it is laid out once
// and kept while the note is dragged, scaled or faded and the camera moves.
// Every letter typed into a note makes a new text, so the oldest ones go.
const MAX_NOTES = 1000;
const notes = new Map<string, NoteDrawing>();

/** What is drawn for a note that says `text`, at scale 1 and from (0, 0). */
export function noteDrawing(text: string): NoteDrawing {
  const known = notes.get(text);
  if (known) return known;
  const drawing = draw_note(text);
  for (const oldest of notes.keys()) {
    if (notes.size < MAX_NOTES) break;
    notes.delete(oldest);
  }
  notes.set(text, drawing);
  return drawing;
}

/** The area of a note, to frame it and to grab it by. */
export function noteBounds({
  text,
  x,
  y,
  scale = 1,
}: {
  text: string;
  x: number;
  y: number;
  scale?: number;
}): Box {
  const { bounds } = noteDrawing(text);
  return {
    x: x + bounds.x * scale,
    y: y + bounds.y * scale,
    width: bounds.width * scale,
    height: bounds.height * scale,
  };
}
