import type { Camera } from "../../../web/src/routes/projects/[namespace]/[project]/modeling/blend";
import type { DiagramScene } from "../../../web/src/routes/projects/[namespace]/[project]/modeling/scene";

/** What the stage shows right now. */
class Shown {
  scene = $state.raw<DiagramScene>({
    nodes: [],
    edges: [],
    notes: [],
    overlays: [],
  });
  camera = $state.raw<Camera>({ x: 0, y: 0, zoom: 1 });
  viewKey = $state("");
}

export const stage = new Shown();
