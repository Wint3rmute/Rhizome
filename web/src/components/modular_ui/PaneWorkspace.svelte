<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { on } from "svelte/events";
  import Pane from "./Pane.svelte";
  import Splitter from "./Splitter.svelte";
  import { fitPanes } from "./fitPanes";
  import type { createPaneLayout, PaneSide } from "./paneLayout";

  let {
    scope,
    store,
    leftTitle,
    rightTitle,
    left,
    right,
    children,
    leftTour,
    rightTour,
    testid,
    minCenter,
  }: {
    scope: string;
    store: ReturnType<typeof createPaneLayout>;
    leftTitle: string;
    rightTitle?: string | undefined;
    left: Snippet;
    right?: Snippet;
    children: Snippet;
    leftTour?: string;
    rightTour?: string;
    testid?: string;
    minCenter?: number;
  } = $props();

  // Switching modes can replace the store without unmounting the canvas.
  let layout = $derived(store.read());
  let width = $state(0);
  let fit = $derived(fitPanes(width, layout, !!rightTitle, minCenter));
  let compact = $derived(fit.compact);
  let drawer = $derived.by<PaneSide | null>(() => {
    // Drop temporary drawers when switching modes or returning to desktop.
    void store;
    void compact;
    return null;
  });
  let root: HTMLDivElement;
  function hidden(side: PaneSide) {
    return fit.compact
      ? drawer !== side
      : side === "left"
        ? layout.leftHidden
        : layout.rightHidden;
  }
  function resize(side: PaneSide, delta: number) {
    const next =
      side === "left"
        ? Math.min(fit.maxLeft, fit.leftWidth + delta)
        : Math.min(fit.maxRight, fit.rightWidth - delta);
    layout = store.resize(layout, side, next);
    store.write(layout);
  }
  function toggle(side: PaneSide, show: boolean) {
    if (fit.compact) drawer = show ? side : null;
    else {
      layout = show ? store.show(layout, side) : store.hide(layout, side);
      store.write(layout);
    }
    void tick().then(() =>
      root
        ?.querySelector<HTMLButtonElement>(
          `[aria-controls="${scope}-pane-${side}"][aria-expanded="${String(show)}"]`,
        )
        ?.focus({ preventScroll: true }),
    );
  }
  export function closeDrawer() {
    if (drawer) toggle(drawer, false);
  }
  export function inspect(drawerOnly = false) {
    if (drawerOnly && !fit.compact) return;
    if (rightTitle && hidden("right")) toggle("right", true);
  }
  $effect(() => {
    if (!drawer) return;
    if (drawer === "right" && !rightTitle) {
      drawer = null;
      return;
    }
    return on(document, "keydown", (event) => {
      if (
        event.defaultPrevented ||
        event.key !== "Escape" ||
        document.querySelector(".modal-open,dialog[open]")
      )
        return;
      event.stopPropagation();
      event.preventDefault();
      closeDrawer();
    });
  });
</script>

{#snippet sidePane(side: PaneSide, title: string, content: Snippet)}
  <Pane
    {scope}
    {title}
    {side}
    tourTarget={side === "left" ? leftTour : rightTour}
    responsive={false}
    drawer={fit.compact}
    blocked={drawer !== null && drawer !== side}
    width={side === "left" ? fit.leftWidth : fit.rightWidth}
    hidden={hidden(side)}
    onhide={() => toggle(side, false)}
    onshow={() => toggle(side, true)}
  >
    {@render content()}
  </Pane>
{/snippet}
{#snippet splitter(side: PaneSide, title: string)}
  <Splitter
    testid="{scope}-splitter-{side}"
    panelName={title.toLowerCase()}
    value={side === "left" ? fit.leftWidth : fit.rightWidth}
    max={side === "left" ? fit.maxLeft : fit.maxRight}
    responsive={false}
    hidden={fit.compact || hidden(side)}
    onresize={(delta) => resize(side, delta)}
  />
{/snippet}

<div
  bind:this={root}
  bind:clientWidth={width}
  data-testid={testid}
  class="relative flex flex-1 min-w-0 min-h-0 w-full overflow-hidden"
>
  {@render sidePane("left", leftTitle, left)}
  {@render splitter("left", leftTitle)}
  <div class="contents" inert={drawer !== null}>
    {@render children()}
  </div>
  {#if rightTitle && right}
    {@render splitter("right", rightTitle)}
    {@render sidePane("right", rightTitle, right)}
  {/if}
  {#if drawer}
    <button
      type="button"
      class="absolute inset-0 z-20 bg-black/20"
      aria-label="Dismiss panel"
      onclick={closeDrawer}
    ></button>
  {/if}
</div>
