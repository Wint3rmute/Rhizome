<script lang="ts">
  // A comment's Markdown. Comments come from other people, so on top of the
  // shared renderer's escaping of raw HTML the result goes through
  // DOMPurify, which also drops `javascript:` links. Images and other media
  // are removed too: they would make every reader's browser fetch a URL the
  // commenter picked, telling them who read the thread and when.
  import DOMPurify from "dompurify";
  import { renderMarkdown } from "../markdownRenderer";

  let { body }: { body: string } = $props();

  // Elements that load a remote resource on their own.
  const REMOTE_CONTENT = [
    "img",
    "picture",
    "source",
    "video",
    "audio",
    "track",
    "svg",
    "math",
    "iframe",
    "object",
    "embed",
    "link",
    "style",
  ];

  let html = $derived(
    DOMPurify.sanitize(renderMarkdown(body), { FORBID_TAGS: REMOTE_CONTENT }),
  );
</script>

<div
  class="markdown prose prose-sm max-w-none text-base-content wrap-break-word"
  data-testid="comment-body"
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- escaped by renderMarkdown and sanitized by DOMPurify -->
  {@html html}
</div>
