<script lang="ts">
  // The Overview's view gallery: a read-only, flat 2D picture of each
  // defined view, cycling on its own. The picture is the shared read-only
  // DiagramViewer (the same read-only scene embeds draw, tweening between views).
  // Prev/next and play/pause move it by hand, and "Open view" takes the
  // shown view to Modeling.
  //
  // It holds while the pointer or keyboard focus is on the picture (not the
  // footer controls), so a view being read never slides away, and never cycles on its own under reduced
  // motion (see `galleryAutoplays`).
  import { projectParams } from "../../../../../vfs/projectId";
  import Toolbar from "../../../../../components/Toolbar.svelte";
  import ToolbarToggle from "../../../../../components/ToolbarToggle.svelte";
  import PanelHeader from "../../../../../components/PanelHeader.svelte";
  import { resolve } from "$app/paths";
  import { prefersReducedMotion } from "svelte/motion";
  import Icon from "../../../../../components/Icon.svelte";
  import {
    ariaKeyShortcuts,
    handleShortcut,
    shortcutHint,
  } from "../../../../../shortcuts/registry";
  import EmptyState from "../../../../../components/EmptyState.svelte";
  import { builtin, ICON_STROKE_EMPHASIS } from "../../../../../iconHelper";
  import DiagramViewer from "../modeling/DiagramViewer.svelte";
  import { type CinematicOptions } from "../modeling/cinematic";
  import { createCinematicOptions } from "../modeling/cinematicOptions.svelte";
  import {
    GALLERY_INTERVAL_MS,
    galleryAutoplays,
    stepGallery,
  } from "./gallery";

  let {
    projectId,
    views,
    loaded = true,
    intervalMs = GALLERY_INTERVAL_MS,
  }: {
    projectId: string;
    /** Paths relative to `views/` of the views that have a picture. */
    views: readonly string[];
    /** False until the view list has been read, so no empty state flashes. */
    loaded?: boolean;
    /** How long each view stays up while the gallery plays. */
    intervalMs?: number;
  } = $props();

  const prevIcon = builtin("chevron-left");
  const nextIcon = builtin("chevron-right");
  const playIcon = builtin("play");
  const pauseIcon = builtin("pause");
  const cameraIcon = builtin("video");
  const gridIcon = builtin("grid-3x3");
  const maximizeIcon = builtin("maximize");
  const minimizeIcon = builtin("minimize");
  const openIcon = builtin("square-arrow-up-right");
  const emptyIcon = builtin("layers");

  let index = $state(0);
  let playing = $state(true);
  let hovered = $state(false);
  let focused = $state(false);
  // Fills the window over the page; Escape or the same button restores it.
  let maximized = $state(false);
  // Cinematic mode with the same default perspective as the modeling
  // Viewer widget; the on/off switch is the app-wide one.
  let cinematic: CinematicOptions = createCinematicOptions();
  // The background grid, on by default like the modeling canvas. Transient
  // too: it resets on reload.
  let gridVisible = $state(true);

  // A view list that shrank (a view deleted elsewhere) must not leave the
  // index pointing past its end.
  let current = $derived(
    views.length === 0 ? 0 : Math.min(index, views.length - 1),
  );
  let path = $derived(views[current] ?? null);
  let name = $derived(path?.replace(/\.hcl$/, "") ?? "");
  let many = $derived(views.length > 1);

  let autoplaying = $derived(
    galleryAutoplays({
      playing,
      paused: hovered || focused,
      reducedMotion: prefersReducedMotion.current,
      count: views.length,
    }),
  );

  // One timer per shown view: a manual step restarts the countdown, and
  // pausing drops it (the next view gets a full interval on resume).
  $effect(() => {
    if (!autoplaying) return;
    const shown = current;
    const count = views.length;
    const timer = setTimeout(() => {
      index = stepGallery(shown, 1, count);
    }, intervalMs);
    return () => clearTimeout(timer);
  });

  function step(delta: number) {
    index = stepGallery(current, delta, views.length);
  }

  // ←/→ (registry: gallery.previous / gallery.next) on the footer's
  // controls step through the views.
  function onkeydown(event: KeyboardEvent) {
    if (!many) return;
    handleShortcut(
      event,
      "gallery",
      {
        typing: false,
        dialogOpen: false,
        readonly: false,
        selection: { nodes: 0, notes: 0, primaryNode: false },
      },
      {
        "gallery.previous": () => step(-1),
        "gallery.next": () => step(1),
      },
    );
  }

  // The scene fits a view when it is shown, not when its frame changes size,
  // so a resized window would leave the picture off-centre: refit once the
  // frame has settled.
  let viewer = $state<{ zoomToFill: () => void } | undefined>(undefined);
  let stageWidth = $state(0);
  let stageHeight = $state(0);
  let fittedSize = "";
  $effect(() => {
    const size = `${String(stageWidth)}x${String(stageHeight)}`;
    if (stageWidth === 0 || stageHeight === 0) return;
    if (fittedSize === "") {
      fittedSize = size;
      return;
    }
    if (size === fittedSize) return;
    const timer = setTimeout(() => {
      fittedSize = size;
      viewer?.zoomToFill();
    }, 150);
    return () => clearTimeout(timer);
  });

  let openHref = $derived(
    path
      ? resolve("/projects/[namespace]/[project]/modeling/[...view]", {
          ...projectParams(projectId),
          view: path,
        })
      : null,
  );
</script>

<svelte:window
  onkeydown={(event) => {
    if (maximized && event.key === "Escape") maximized = false;
  }}
/>

<section
  class="card flex flex-col overflow-hidden {maximized
    ? 'fixed inset-0 z-50 rounded-none bg-base-100'
    : 'min-h-[26rem] flex-1'}"
  aria-roledescription="carousel"
  aria-label="View gallery"
  data-testid="overview-gallery"
>
  <PanelHeader title="Views">
    {#snippet meta()}
      {#if path}
        <span
          class="min-w-0 truncate font-mono text-[13px] text-base-content"
          data-testid="gallery-view-name"
          aria-live={autoplaying ? "off" : "polite"}
        >
          {name}
        </span>
        {#if many}
          <span
            class="ml-auto shrink-0 font-mono text-xs text-muted tabular-nums"
            data-testid="gallery-counter"
          >
            {current + 1} / {views.length}
          </span>
        {/if}
      {/if}
    {/snippet}
  </PanelHeader>

  <div
    class="relative flex min-h-0 flex-1 overflow-hidden bg-base-200"
    data-testid="gallery-stage"
    onpointerenter={() => (hovered = true)}
    onpointerleave={() => (hovered = false)}
    onfocusin={() => (focused = true)}
    onfocusout={(event) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node && event.currentTarget.contains(next))) {
        focused = false;
      }
    }}
    bind:clientWidth={stageWidth}
    bind:clientHeight={stageHeight}
    role="group"
    aria-roledescription="slide"
    aria-label={path ? `View ${name}` : "No views"}
  >
    {#if path}
      <DiagramViewer
        bind:this={viewer}
        {projectId}
        diagramPath={path}
        {gridVisible}
        {cinematic}
      />
      {#if autoplaying}
        <!-- Time left on this view: refills for each view and each resume. -->
        {#key `${current}:${String(autoplaying)}`}
          <div
            class="gallery-progress absolute bottom-0 left-0 h-0.5 bg-line-strong"
            style="animation-duration: {intervalMs}ms"
            aria-hidden="true"
          ></div>
        {/key}
      {/if}
    {:else if loaded}
      <div class="flex flex-1 items-center justify-center p-6">
        <EmptyState
          icon={emptyIcon}
          title="No views yet"
          description="Place components on a view in Modeling and it shows up here."
          testid="gallery-empty"
        >
          {#snippet actions()}
            <a
              class="btn btn-sm"
              href={resolve(
                "/projects/[namespace]/[project]/modeling/[...view]",
                {
                  ...projectParams(projectId),
                  view: "",
                },
              )}
            >
              Open Modeling
            </a>
          {/snippet}
        </EmptyState>
      </div>
    {/if}
  </div>

  {#if path}
    <Toolbar
      label="Gallery controls"
      floating={false}
      class="relative z-10 flex h-9 shrink-0 items-stretch border-t border-line bg-base-100"
    >
      {#if many}
        <button
          type="button"
          class="btn btn-ghost btn-sm toolbar-icon-cell"
          aria-label="Previous view"
          title="Previous view ({shortcutHint('gallery.previous')})"
          aria-keyshortcuts={ariaKeyShortcuts("gallery.previous")}
          onclick={() => step(-1)}
          {onkeydown}
        >
          <Icon
            icon={prevIcon}
            strokeWidth={ICON_STROKE_EMPHASIS}
            class="h-4 w-4"
          />
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm toolbar-icon-cell"
          aria-label={playing ? "Pause gallery" : "Play gallery"}
          title={playing ? "Pause gallery" : "Play gallery"}
          onclick={() => (playing = !playing)}
          {onkeydown}
        >
          <Icon
            icon={playing ? pauseIcon : playIcon}
            strokeWidth={ICON_STROKE_EMPHASIS}
            class="h-4 w-4"
          />
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm toolbar-icon-cell"
          aria-label="Next view"
          title="Next view ({shortcutHint('gallery.next')})"
          aria-keyshortcuts={ariaKeyShortcuts("gallery.next")}
          onclick={() => step(1)}
          {onkeydown}
        >
          <Icon
            icon={nextIcon}
            strokeWidth={ICON_STROKE_EMPHASIS}
            class="h-4 w-4"
          />
        </button>
      {/if}
      <ToolbarToggle
        iconOnly
        label="Cinematic mode"
        title="Cinematic mode"
        pressed={cinematic.enabled}
        ontoggle={() => (cinematic.enabled = !cinematic.enabled)}
        data-testid="gallery-cinematic-toggle"
        class="ml-auto"
        {onkeydown}
      >
        {#snippet icon()}
          <Icon
            icon={cameraIcon}
            strokeWidth={ICON_STROKE_EMPHASIS}
            class="h-4 w-4"
          />
        {/snippet}
      </ToolbarToggle>
      <ToolbarToggle
        iconOnly
        label="Grid"
        title="Grid"
        pressed={gridVisible}
        ontoggle={() => (gridVisible = !gridVisible)}
        data-testid="gallery-grid-toggle"
        {onkeydown}
      >
        {#snippet icon()}
          <Icon
            icon={gridIcon}
            strokeWidth={ICON_STROKE_EMPHASIS}
            class="h-4 w-4"
          />
        {/snippet}
      </ToolbarToggle>
      <ToolbarToggle
        iconOnly
        label={maximized ? "Exit full screen" : "Full screen"}
        title={maximized ? "Exit full screen (Esc)" : "Full screen"}
        pressed={maximized}
        ontoggle={() => (maximized = !maximized)}
        data-testid="gallery-maximize"
        {onkeydown}
      >
        {#snippet icon()}
          <Icon
            icon={maximized ? minimizeIcon : maximizeIcon}
            strokeWidth={ICON_STROKE_EMPHASIS}
            class="h-4 w-4"
          />
        {/snippet}
      </ToolbarToggle>
      {#if openHref}
        <a
          class="btn btn-primary btn-sm"
          href={openHref}
          data-testid="gallery-open-view"
          {onkeydown}
        >
          <Icon
            icon={openIcon}
            strokeWidth={ICON_STROKE_EMPHASIS}
            class="h-4 w-4"
          />
          Open view
        </a>
      {/if}
    </Toolbar>
  {/if}
</section>

<style>
  .gallery-progress {
    width: 0;
    animation-name: gallery-progress;
    animation-timing-function: linear;
    animation-fill-mode: forwards;
  }
  @keyframes gallery-progress {
    to {
      width: 100%;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .gallery-progress {
      display: none;
    }
  }
</style>
