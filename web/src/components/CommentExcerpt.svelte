<script lang="ts">
  // The start of a comment, as activity lists and notifications quote it.
  import { renderExcerpt } from "./markdownRenderer";

  let {
    markdown,
    class: className = "",
  }: { markdown: string; class?: string } = $props();
</script>

<span class="block break-words {className}" data-testid="comment-excerpt">
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- html is escaped by renderExcerpt (see markdownRenderer.ts) -->
  {@html renderExcerpt(markdown)}
</span>
