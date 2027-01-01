<script lang="ts">
  import DiagramSceneView from "../../../web/src/routes/projects/[namespace]/[project]/modeling/DiagramSceneView.svelte";
  import { ROUTED } from "./morph";
  import { during } from "./time";
  import { stage } from "./state.svelte";
  import { CANVAS } from "../../remotion/src/launch/script";

  // Double the fade-in speed without moving its start or changing the fade-out.
  const labelOpacity = (start: number, end: number) =>
    during(stage.assembly, start, stage.returning ? end : (start + end) / 2);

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
  style:--words={labelOpacity(0.72, 1)}
  style:--details={labelOpacity(ROUTED, 0.96)}
  style:--arrows={during(stage.assembly, ROUTED, 0.96)}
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
