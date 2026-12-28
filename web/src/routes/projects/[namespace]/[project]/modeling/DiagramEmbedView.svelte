<script lang="ts">
  import { projectParams } from "../../../../../vfs/projectId";
  import { resolve } from "$app/paths";
  import Icon from "../../../../../components/Icon.svelte";
  import Toolbar from "../../../../../components/Toolbar.svelte";
  import { builtin } from "../../../../../iconHelper";
  import DiagramSceneView from "./DiagramSceneView.svelte";
  import type { HoverDoc } from "./componentDocs.svelte";
  import type { DiagramScene } from "./scene";

  let {
    scene,
    projectId = null,
    diagramPath = null,
    onnodeclick,
    docOf,
  }: {
    scene: DiagramScene;
    projectId?: string | null;
    diagramPath?: string | null;
    /** Optional node interaction — wired to drill-down navigation by the embed page. */
    onnodeclick?: ((index: number) => void) | undefined;
    /** A component's documentation, shown by the cursor over its box. */
    docOf?: ((index: number) => HoverDoc | null) | undefined;
  } = $props();

  let sceneView = $state<DiagramSceneView | undefined>();
  let zoom = $state(1);

  // The interactive editor, opened on this very diagram. `diagramPath` is the
  // path relative to `views/`, which is exactly what the modeling route's rest
  // param takes — so it goes in the URL as a path, not a query parameter.
  let fullDiagramUrl = $derived.by(() => {
    if (!projectId) return null;
    return resolve("/projects/[namespace]/[project]/modeling/[...view]", {
      ...projectParams(projectId),
      view: diagramPath ?? "",
    });
  });
</script>

<div class="relative flex-1 w-full h-full bg-base-200 overflow-hidden">
  <DiagramSceneView
    bind:this={sceneView}
    bind:shownZoom={zoom}
    {scene}
    viewKey={diagramPath ?? ""}
    pannable
    linkNodes
    onNodeClick={onnodeclick}
    {docOf}
  />

  <Toolbar label="View" class="absolute bottom-4 left-1/2 -translate-x-1/2">
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      onclick={() => sceneView?.zoomToFill()}
      title="Zoom to fill (fit content in view)"
    >
      <Icon icon={builtin("scan")} />
      Fit
    </button>
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      onclick={() => sceneView?.resetZoom()}
      title="Reset view (100% zoom)"
    >
      <Icon icon={builtin("rotate-ccw")} />
      Reset
    </button>
    <span class="toolbar-text text-muted" aria-label="Zoom">
      {Math.round(zoom * 100)}%
    </span>
    {#if fullDiagramUrl}
      <a
        href={fullDiagramUrl}
        target="_blank"
        rel="noopener noreferrer"
        class="btn btn-primary btn-sm"
        title="Open full interactive diagram in Rhizome"
      >
        <span>Open in Rhizome</span>
        <span aria-hidden="true">↗</span>
      </a>
    {/if}
  </Toolbar>
</div>
