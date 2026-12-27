<script lang="ts">
  import { projectParams } from "../../../../../vfs/projectId";
  import { resolve } from "$app/paths";
  import DiagramViewport from "./DiagramViewport.svelte";
  import DiagramCanvas from "./DiagramCanvas.svelte";
  import { sceneBounds } from "./blend";
  import type { DiagramScene } from "./scene";

  let {
    scene,
    projectId = null,
    diagramPath = null,
    onnodeclick,
    onnodehover,
  }: {
    scene: DiagramScene;
    projectId?: string | null;
    diagramPath?: string | null;
    /** Optional node interaction — wired to drill-down navigation by the embed page. */
    onnodeclick?: ((index: number) => void) | undefined;
    /** Optional hover callback — fired with the component index + mouse event on enter, then with `null` on leave. */
    onnodehover?:
      ((index: number | null, event?: MouseEvent) => void) | undefined;
  } = $props();

  let bounds = $derived(sceneBounds(scene));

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

<DiagramViewport stateKey={undefined} {bounds} viewportIdentity={diagramPath}>
  {#snippet content()}
    <DiagramCanvas
      {scene}
      markerId="embed-arrow"
      linkNodes
      onNodeClick={onnodeclick}
      onNodeHover={onnodehover}
    />
  {/snippet}

  {#snippet toolbarExtra()}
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
  {/snippet}
</DiagramViewport>
