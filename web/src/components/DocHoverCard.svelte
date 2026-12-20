<script lang="ts">
  // A component's documentation, floating by the cursor over a read-only
  // diagram (Modeling's viewer, Flows): its full name, tags and Markdown.
  // Hangs below or above the cursor on a short line (like a comment
  // thread's popup), stays inside the container, and caps its height to the
  // room on its side so a long doc is clipped instead of cut off. Never takes the pointer.
  // It opens once the pointer has rested on a component for HOVER_REST_MS,
  // then follows the pointer while it stays on that component. Its shell
  // (`popup` in app.css) is the comment-thread popup's too.
  import { untrack } from "svelte";
  import { builtin } from "../iconHelper";
  import DocumentationTags from "./DocumentationTags.svelte";
  import Icon from "./Icon.svelte";
  import Markdown from "./Markdown.svelte";
  import { HOVER_REST_MS } from "./hoverRest";
  import { HAIRLINE } from "../routes/projects/[namespace]/[project]/modeling/primitives/stroke";

  export interface HoverDoc {
    fullName: string;
    tags: string[];
    content: string | undefined;
  }

  let {
    doc,
    at,
    container,
    zoom = 1,
  }: {
    doc: HoverDoc | null;
    /** The cursor, relative to the positioned container. */
    at: { x: number; y: number } | null;
    /** The container's size in pixels. */
    container: { w: number; h: number };
    /** The diagram camera's zoom (screen pixels per diagram unit), so the
     * line to the cursor is a diagram hairline, as on a comment's popup. */
    zoom?: number;
  } = $props();

  // The doc on screen: set once the pointer rests, kept while it moves
  // within the same component, dropped when it leaves.
  let shown = $state<HoverDoc | null>(null);
  $effect(() => {
    const next = doc;
    if (next === null || at === null) {
      shown = null;
      return;
    }
    const current = untrack(() => shown);
    if (current !== null && current.fullName === next.fullName) {
      shown = next;
      return;
    }
    shown = null;
    const timer = setTimeout(() => (shown = next), HOVER_REST_MS);
    return () => clearTimeout(timer);
  });

  // Like a comment thread's popup: the card hangs above or below the
  // cursor (on the side with more room), joined to it by a line, and
  // starts a little left of it so the line meets the card near its corner.
  const GAP = 18;
  const LEAD = 48;
  const MARGIN = 8;
  let size = $state({ w: 0, h: 0 });
  let placement = $derived.by(() => {
    const pos = at ?? { x: 0, y: 0 };
    const above = pos.y > container.h - pos.y;
    const room = above
      ? pos.y - GAP - MARGIN
      : container.h - pos.y - GAP - MARGIN;
    const maxHeight = Math.max(room, 100);
    const h = Math.min(size.h, maxHeight);
    const left = Math.max(
      MARGIN,
      Math.min(pos.x - LEAD, container.w - size.w - MARGIN),
    );
    return {
      left,
      top: above ? pos.y - GAP - h : pos.y + GAP,
      above,
      maxHeight,
      joint: pos.x - left,
    };
  });
</script>

{#if shown && at}
  <div
    bind:clientWidth={size.w}
    bind:clientHeight={size.h}
    class="absolute z-30 max-w-[calc(100%-1rem)] pointer-events-none"
    style="left: {placement.left}px; top: {placement.top}px;"
  >
    <div
      class="doc-joint"
      class:above={placement.above}
      style="left: {placement.joint}px; height: {GAP}px; width: {HAIRLINE *
        zoom}px;"
    ></div>
    <section
      class="popup doc-popup"
      style="max-height: {placement.maxHeight}px;"
      data-testid="component-doc-tooltip"
      aria-label="Component documentation"
    >
      <header class="popup-header">
        <Icon icon={builtin("book-open")} class="size-4" />
        <span class="min-w-0 flex-1 truncate">{shown.fullName}</span>
      </header>
      <div class="popup-body overflow-hidden">
        <DocumentationTags tags={shown.tags} />
        {#if shown.content}
          <Markdown content={shown.content} />
        {/if}
      </div>
    </section>
  </div>
{/if}

<style>
  /* The line from the cursor to the card, as on a comment thread's popup. */
  .doc-joint {
    position: absolute;
    bottom: 100%;
    transform: translateX(-50%);
    background: var(--line-strong);
  }
  .doc-joint.above {
    top: 100%;
    bottom: auto;
  }
</style>
