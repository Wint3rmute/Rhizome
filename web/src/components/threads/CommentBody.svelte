<script lang="ts">
  // A comment's Markdown. Comments come from other people, so on top of the
  // shared renderer's escaping of raw HTML the result goes through
  // DOMPurify, which also drops `javascript:` links.
  import DOMPurify from "dompurify";
  import { renderMarkdown } from "../markdownRenderer";

  let { body }: { body: string } = $props();

  let html = $derived(DOMPurify.sanitize(renderMarkdown(body)));
</script>

<div
  class="markdown prose prose-sm max-w-none text-base-content wrap-break-word"
  data-testid="comment-body"
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- escaped by renderMarkdown and sanitized by DOMPurify -->
  {@html html}
</div>
