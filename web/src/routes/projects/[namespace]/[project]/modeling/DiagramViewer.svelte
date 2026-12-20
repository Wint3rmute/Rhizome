<script lang="ts">
  import type { ViewOverlay } from "./transition.svelte";
  // Shared read-only diagram session for embed, Inventory and the Overview gallery.
  // Loads the project, compiles it, reads one layout, and draws the doc card.
  // Callers own chrome and, when a node click should navigate, onOpenDiagram.
  import type { ComponentJS, ConnectionJS } from "rhizome";
  import { type Snippet } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import { projectStore } from "../../../../../ProjectState.svelte";
  import { toastState } from "../../../../../ToastState.svelte";
  import { type Dirent, openProjectFs } from "../../../../../vfs/fs";
  import { componentKeyAt, componentKeyIndex } from "../../../../../modelKeys";
  import DocHoverCard from "../../../../../components/DocHoverCard.svelte";
  import { type ProjectDoc, readProjectDocs } from "./docs";
  import { screenZoom } from "../../../../../components/hoverRest";
  import { findComponentDiagram, linkedComponentIndexes } from "./navigation";
  import {
    type Annotation,
    type DiagramLayout,
    emptyDiagramLayout,
    mapLayoutToBoxes,
    readDiagramLayoutFile,
    VIEW_LAYOUT_DIR,
  } from "./persistence";
  import type { DiagramStaticBox, DiagramStaticPort } from "./types";
  import { staticPortsByIndex } from "../../../../../modelView";
  import {
    buildReadOnlyScene,
    type DiagramNode,
    type DiagramScene,
  } from "./scene";
  import { DEFAULT_CINEMATIC, type CinematicOptions } from "./cinematic";
  import DiagramSceneView from "./DiagramSceneView.svelte";

  export interface DiagramView {
    components: ComponentJS[];
    connections: ConnectionJS[];
    boxes: Record<number, DiagramStaticBox>;
    annotations: Annotation[];
    /** Port data by component index, for labels and edge anchoring (no dots). */
    portsByIndex: Record<number, DiagramStaticPort[]>;
    linked: Set<number>;
    onnodeclick: (index: number) => void;
    onnodehover: (index: number | null, event?: MouseEvent) => void;
  }

  let {
    projectId = null,
    diagramPath = null,
    onOpenDiagram,
    onSelectComponent,
    linkLabel,
    pending,
    whenEmpty,
    whenMissing,
    children,
    gridVisible = false,
    cinematic = DEFAULT_CINEMATIC,
    overlay,
  }: {
    projectId?: string | null;
    /** Path relative to `views/`, e.g. `overview.hcl`. */
    diagramPath?: string | null;
    /** Navigate to a component's detail diagram. Omit for a preview that does not navigate; missing views then do not toast. */
    onOpenDiagram?: ((path: string) => void) | undefined;
    /**
     * Report a clicked node by its index in the compiled model, for a surface
     * where a click means something other than opening a detail diagram —
     * Inventory focuses itself on the definition the node came from, which is a
     * *different label* from the one on the canvas, so only the caller can say
     * what the click means. Takes precedence over `onOpenDiagram`: a node means
     * one thing at a time.
     */
    onSelectComponent?: ((index: number) => void) | undefined;
    /** Forwarded to DiagramCanvas, which documents it. */
    linkLabel?: ((node: DiagramNode) => string) | undefined;
    /** Shown until the layout file has loaded. Omit to render the picture immediately. */
    pending?: Snippet | undefined;
    /** Shown when the loaded layout has nothing placed. Omit to render an empty picture. */
    whenEmpty?: Snippet | undefined;
    /** Shown when `views/<diagramPath>` does not exist. Omit to treat that as an empty layout. */
    whenMissing?: Snippet | undefined;
    /** Picture to draw. Omit for the read-only static view (Inventory, embeds). */
    children?: Snippet<[DiagramView]> | undefined;
    /** Whether the background grid is drawn. Inventory binds this to their minimal toolbar. */
    gridVisible?: boolean;
    /** Cinematic tilt, forwarded to the scene view. Defaults off so
     * inventory, embed and book previews keep their flat picture; explore
     * opts in and wires it to the re-used Viewer panel. */
    cinematic?: CinematicOptions;
    /** SVG drawn over the read-only picture (thread pins), given the scene
     * on screen and the label of the system the view shows. */
    overlay?:
      | Snippet<
          [
            {
              scene: DiagramScene;
              system: string;
              viewOverlay: ViewOverlay;
            },
          ]
        >
      | undefined;
  } = $props();

  let sceneView = $state<{ zoomToFill: () => void } | undefined>(undefined);

  export function zoomToFill(): void {
    sceneView?.zoomToFill();
  }

  // Compiled model and sources come from the project-scoped context; the
  // viewer only owns the diagram-layout and docs reads that are specific to it.
  const projectModel = getProjectModel();

  let docs = $state<ProjectDoc[]>([]);
  let layout = $state<DiagramLayout>(emptyDiagramLayout());
  let layoutLoaded = $state(false);
  let layoutMissing = $state(false);
  // The diagram `layout` was read from. It lags `diagramPath` while the next
  // layout loads, and is what the scene view is keyed on: keying on
  // `diagramPath` would announce the new view while the scene still shows the
  // old one, start the switch tween towards it, and drop the real layout when
  // it lands mid-tween — the old diagram stays up until the next switch.
  let layoutPath = $state<string | null>(null);
  let diagramEntries = $state<Dirent[]>([]);

  $effect(() => {
    const id = projectId;
    if (!id) {
      docs = [];
      diagramEntries = [];
      return;
    }
    let cancelled = false;
    const fs = openProjectFs(projectStore, id);
    readProjectDocs(fs)
      .then((loaded) => {
        if (!cancelled) docs = loaded;
      })
      .catch(() => {
        if (!cancelled) docs = [];
      });
    fs.readdir(VIEW_LAYOUT_DIR, { recursive: true })
      .then((entries) => {
        if (cancelled) return;
        diagramEntries = entries.filter(
          (entry) => entry.isFile() && entry.name.endsWith(".hcl"),
        );
      })
      .catch(() => {
        if (!cancelled) diagramEntries = [];
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const id = projectId;
    const path = diagramPath;
    if (!id || !path) {
      layout = emptyDiagramLayout();
      layoutPath = null;
      layoutMissing = false;
      layoutLoaded = true;
      return;
    }
    layoutLoaded = false;
    layoutMissing = false;
    let cancelled = false;
    const fs = openProjectFs(projectStore, id);
    const fullPath = `${VIEW_LAYOUT_DIR}/${path}`;
    // Probe first: readDiagramLayoutFile turns a missing file into an empty
    // layout, and Inventory must tell "no file yet" from "file, nothing placed".
    fs.readFile(fullPath)
      .then(() => readDiagramLayoutFile(fs, fullPath))
      .then((loaded) => {
        if (cancelled) return;
        layout = loaded;
        layoutPath = path;
        layoutMissing = false;
        layoutLoaded = true;
      })
      .catch(() => {
        if (cancelled) return;
        layout = emptyDiagramLayout();
        layoutPath = path;
        layoutMissing = true;
        layoutLoaded = true;
      });
    return () => {
      cancelled = true;
    };
  });

  let components = $derived(projectModel.components);
  // Read-only viewers skip connections hidden in this view (`connection
  // "name" { hidden = true }`). Hiding is keyed by name, so all copies of
  // one declaration are skipped together. Placement filtering stays in
  // DiagramCanvas (edges without both endpoints placed are not drawn).
  let connections = $derived.by(() => {
    const all = projectModel.connections;
    const hidden = layout.connections;
    if (!hidden) return all;
    return all.filter((conn) => hidden[conn.label]?.hidden !== true);
  });
  let componentKeys = $derived(
    projectModel.model ? projectModel.model.component_keys() : [],
  );
  let keyToIndex = $derived(componentKeyIndex(projectModel.model));
  let boxes = $derived(mapLayoutToBoxes(layout.checked, keyToIndex));
  let annotations = $derived(layout.annotations ?? []);
  let linked = $derived(
    linkedComponentIndexes(components, componentKeys, diagramEntries),
  );

  let docsByLabel = $derived.by(() => {
    const map = new SvelteMap<string, string>();
    for (const doc of docs) map.set(doc.key, doc.content);
    return map;
  });

  let hoveredIndex = $state<number | null>(null);
  let hoverClient = $state<{ x: number; y: number } | null>(null);
  let hoverPos = $state<{ x: number; y: number } | null>(null);
  let hoverZoom = $state(1);
  let container = $state<HTMLDivElement | undefined>();

  function positionPopup(): void {
    if (hoveredIndex === null || hoverClient === null || !container) {
      hoverPos = null;
      return;
    }
    const rect = container.getBoundingClientRect();
    hoverPos = {
      x: hoverClient.x - rect.left,
      y: hoverClient.y - rect.top,
    };
  }

  function onnodehover(index: number | null, event?: MouseEvent) {
    hoveredIndex = index;
    if (index === null || !event) {
      hoverClient = null;
      positionPopup();
      return;
    }
    hoverClient = { x: event.clientX, y: event.clientY };
    hoverZoom = screenZoom(event);
    positionPopup();
  }

  // Re-anchor when a sidebar or the page scrolls under a stationary cursor.
  // Capture phase, because `scroll` does not bubble.
  $effect(() => {
    const onScroll = () => positionPopup();
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  });

  // The doc card keeps itself inside the canvas (see DocHoverCard).
  let containerSize = $state({ w: 0, h: 0 });

  let hoveredDoc = $derived.by(() => {
    if (hoveredIndex === null) return null;
    const component = components[hoveredIndex];
    if (!component) return null;
    const content = docsByLabel.get(component.label);
    const tags = component.tags;
    if (content === undefined && !tags.length) return null;
    return { fullName: component.full_name.trim(), tags, content };
  });

  function onnodeclick(index: number) {
    // A surface that says what a click means wins: it has already decided, and
    // re-deriving a detail diagram here would answer a question it never asked.
    if (onSelectComponent) {
      onSelectComponent(index);
      return;
    }
    if (!onOpenDiagram) return;
    const component = components[index];
    if (!component) return;
    const diagram = findComponentDiagram(
      diagramEntries,
      component.label,
      componentKeyAt(componentKeys, index),
    );
    if (diagram) {
      onOpenDiagram(diagram.path);
      return;
    }
    toastState.show(`No detailed view for ${component.label} created`, "info");
  }

  // Whether a click on a node goes anywhere. Drives the `<a>` wrapper, so a
  // preview that only *looks* like it navigates must not claim to be a link.
  let clickable = $derived(
    onOpenDiagram !== undefined || onSelectComponent !== undefined,
  );

  let vacant = $derived(
    layoutLoaded && Object.keys(boxes).length === 0 && annotations.length === 0,
  );

  // Same ports (labels, placement, edge anchoring — no dots) as the editor:
  // model port data with this view's outline spots applied.
  let portsByIndex = $derived.by(() => {
    const out: Record<number, DiagramStaticPort[]> = {};
    for (const [index, ports] of staticPortsByIndex(
      projectModel.model,
      componentKeys,
      layout.ports,
      layout.visiblePorts,
    )) {
      out[index] = ports;
    }
    return out;
  });

  let desiredScene = $derived(
    buildReadOnlyScene({
      components,
      connections,
      boxes,
      annotations,
      linked,
      ids: componentKeys,
      dimUnlinked: onOpenDiagram !== undefined,
      portsByIndex,
    }),
  );
</script>

{#snippet sceneOverlay(scene: DiagramScene, viewOverlay: ViewOverlay)}
  {@render overlay?.({ scene, viewOverlay, system: layout.system ?? "" })}
{/snippet}

<div
  bind:this={container}
  bind:clientWidth={containerSize.w}
  bind:clientHeight={containerSize.h}
  class="relative flex h-full min-h-0 w-full flex-1 flex-col"
>
  {#if !layoutLoaded && pending}
    {@render pending()}
  {:else if layoutMissing && whenMissing}
    {@render whenMissing()}
  {:else if vacant && whenEmpty}
    {@render whenEmpty()}
  {:else if children}
    {@render children({
      components,
      connections,
      boxes,
      annotations,
      portsByIndex,
      linked,
      onnodeclick,
      onnodehover,
    })}
  {:else}
    <DiagramSceneView
      bind:this={sceneView}
      scene={desiredScene}
      viewKey={layoutPath}
      linkNodes={clickable}
      {linkLabel}
      onNodeClick={clickable ? onnodeclick : undefined}
      onNodeHover={onnodehover}
      {gridVisible}
      {cinematic}
      overlay={overlay ? sceneOverlay : undefined}
    />
  {/if}
  <DocHoverCard
    doc={hoveredDoc}
    at={hoverPos}
    container={containerSize}
    zoom={hoverZoom}
  />
</div>
