// Scenes written by hand, for stories and tests about how the canvas draws one.
// What a view of a real model shows comes from Rust (`view_scene`).
import type {
  Scene,
  SceneEdge,
  SceneNode,
  SceneNote,
  ScenePort,
} from "rhizome";

type Draft<T, Needed extends keyof T> = Pick<T, Needed> & Partial<T>;

export type NodeDraft = Omit<Draft<SceneNode, "label">, "box" | "ports"> & {
  box: Draft<SceneNode["box"], "x" | "y" | "width" | "height">;
  ports?: Draft<ScenePort, "label" | "role">[];
};

export interface SceneDraft {
  /** Each after the one it stands in. Its place in the list is its `index`,
   * and its `id`, unless it has its own. */
  nodes?: NodeDraft[];
  edges?: Draft<SceneEdge, "label" | "from" | "to">[];
  notes?: Draft<SceneNote, "text" | "x" | "y">[];
}

export function sceneOf({
  nodes = [],
  edges = [],
  notes = [],
}: SceneDraft): Scene {
  const built = nodes.map((node, index): SceneNode => ({
    id: String(node.index ?? index),
    index,
    ...node,
    box: { textAlign: "center", ...node.box },
    ports: (node.ports ?? []).map((port) => ({ visible: false, ...port })),
  }));
  const idOf = (index: number) =>
    built.find((node) => node.index === index)?.id ?? String(index);
  return {
    nodes: built,
    edges: edges.map((edge, connection) => ({
      id: `${edge.label}:${idOf(edge.from)}:${idOf(edge.to)}`,
      connection,
      arrow: "forward",
      selected: false,
      ...edge,
    })),
    notes: notes.map((note, i) => ({
      id: `note-${String(i)}`,
      scale: 1,
      ...note,
    })),
  };
}
