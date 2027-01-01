<script lang="ts">
  import DiagramSceneView from "../../../web/src/routes/projects/[namespace]/[project]/modeling/DiagramSceneView.svelte";
  import { BENDING, PORTS, ROUTED } from "./morph";
  import { during } from "./time";
  import { stage } from "./state.svelte";
  import { CANVAS } from "../../remotion/src/launch/script";

  // Keep the original fade-out on the faster return to the cloud.
  const fade = (
    start: number,
    end: number,
    returnStart = ROUTED,
    returnEnd = 0.96,
  ) =>
    stage.returning
      ? during(stage.assembly, returnStart, returnEnd)
      : during(stage.assembly, start, end);

  // A port can be around the corner from the old attachment. Mask the
  // guides to the space inside the parent and outside its children while
  // they bend, so a moving endpoint never cuts through a component.
  const guideClip = $derived.by(() => {
    if (!stage.scene.lines?.some((line) => line.tweenPath)) return;
    const boxes = stage.scene.nodes
      .filter((node) => node.opacity !== 0)
      .map(
        ({ box: { x, y, width, height } }) =>
          `M${x},${y}h${width}v${height}h-${width}Z`,
      );
    return boxes.join("");
  });
</script>

<div
  class:assembling={stage.assembly < 1}
  style:--words={fade(BENDING, BENDING + 0.14, 0.72, 1)}
  style:--details={fade(PORTS, PORTS + 0.075)}
  style:--arrows={fade(ROUTED - 0.055, ROUTED)}
  class:routing={!!guideClip}
  style="width: {CANVAS.width}px; height: {CANVAS.height}px; display: flex"
>
  {#if guideClip}
    <svg width="0" height="0" style="position: absolute" aria-hidden="true">
      <clipPath id="guide-clip">
        <path clip-rule="evenodd" d={guideClip} />
      </clipPath>
    </svg>
  {/if}
  <DiagramSceneView
    scene={stage.scene}
    viewKey={stage.viewKey}
    camera={stage.camera}
    gridVisible
  />
</div>
