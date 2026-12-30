<script lang="ts">
  import DiagramSceneView from "../../../web/src/routes/projects/[namespace]/[project]/modeling/DiagramSceneView.svelte";
  import { stage } from "./state.svelte";
  import { CANVAS } from "../../remotion/src/launch/script";
</script>

<div style="width: {CANVAS.width}px; height: {CANVAS.height}px; display: flex">
  <DiagramSceneView
    scene={stage.scene}
    viewKey={stage.viewKey}
    camera={stage.camera}
    gridVisible
  />
</div>
