<script lang="ts">
  // A scene, fitted into the space there is: nothing to drag, no camera. For
  // stories, which show how the canvas draws a scene.
  import { sceneBounds } from "./blend";
  import DiagramCanvas from "./DiagramCanvas.svelte";
  import type { DiagramScene } from "./scene";

  let { scene }: { scene: DiagramScene } = $props();

  /** Empty space around the scene. */
  const PADDING = 40;

  let viewBox = $derived.by(() => {
    const bounds = sceneBounds(scene);
    if (!bounds) return "0 0 100 100";
    return `${bounds.x - PADDING} ${bounds.y - PADDING} ${
      bounds.width + PADDING * 2
    } ${bounds.height + PADDING * 2}`;
  });
</script>

<svg
  class="diagram-text"
  version="1.1"
  width="100%"
  height="100%"
  xmlns="http://www.w3.org/2000/svg"
  {viewBox}
>
  <DiagramCanvas {scene} linkNodes />
</svg>
