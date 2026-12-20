<script lang="ts">
  // A component's documentation, floating by the cursor over a read-only
  // diagram (Modeling's viewer, Flows): its full name, tags and Markdown.
  // Sits 12px below-right of the cursor, flips to the other side when it
  // would cross the container's edge, and caps its height to the container
  // so a long doc is clipped instead of cut off. Never takes the pointer.
  import DocumentationTags from "./DocumentationTags.svelte";
  import Markdown from "./Markdown.svelte";

  export interface HoverDoc {
    fullName: string;
    tags: string[];
    content: string | undefined;
  }

  let {
    doc,
    at,
    container,
  }: {
    doc: HoverDoc | null;
    /** The cursor, relative to the positioned container. */
    at: { x: number; y: number } | null;
    /** The container's size in pixels. */
    container: { w: number; h: number };
  } = $props();

  const OFFSET = 12;
  const MARGIN = 8;
  let size = $state({ w: 0, h: 0 });
  let placement = $derived.by(() => {
    const pos = at ?? { x: 0, y: 0 };
    const maxHeight = Math.max(container.h - 2 * MARGIN, 0);
    const h = Math.min(size.h, maxHeight);
    const flipX = pos.x + OFFSET + size.w > container.w;
    const flipY = pos.y + OFFSET + h > container.h;
    const left = flipX ? pos.x - OFFSET - size.w : pos.x + OFFSET;
    const top = flipY ? pos.y - OFFSET - h : pos.y + OFFSET;
    return {
      left: Math.max(left, MARGIN),
      top: Math.max(top, MARGIN),
      maxHeight,
    };
  });
</script>

{#if doc && at}
  <div
    bind:clientWidth={size.w}
    bind:clientHeight={size.h}
    class="absolute z-30 w-88 max-w-[calc(100%-1rem)] pointer-events-none"
    style="left: {placement.left}px; top: {placement.top}px;"
  >
    <div
      class="doc-popup card border-line-strong shadow-(--shadow-overlay) overflow-hidden p-4"
      style="max-height: {placement.maxHeight}px;"
      data-testid="component-doc-tooltip"
    >
      {#if doc.fullName}
        <div class="prose prose-sm max-w-none text-base-content mb-2">
          <h1>{doc.fullName}</h1>
        </div>
      {/if}
      <DocumentationTags tags={doc.tags} />
      {#if doc.content}
        <Markdown content={doc.content} />
      {/if}
    </div>
  </div>
{/if}
