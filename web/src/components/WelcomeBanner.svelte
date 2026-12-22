<script lang="ts">
  import { onMount } from "svelte";
  import { z } from "zod";
  import DOMPurify from "dompurify";
  import { currentInstance, isServerInstance } from "../instance";
  import { renderMarkdown } from "./markdownRenderer";

  const storageKey = "rhizome.dismissedWelcomeBanner";
  const Banner = z.object({ markdown: z.string(), hash: z.string() });
  let banner = $state<z.infer<typeof Banner> | null>(null);

  onMount(async () => {
    if (!isServerInstance(currentInstance())) return;
    try {
      const response = await fetch("/api/welcome-banner", {
        cache: "no-store",
      });
      if (!response.ok) return;
      const result = Banner.safeParse(await response.json());
      if (!result.success) return;
      banner = result.data;
      if (localStorage.getItem(storageKey) === banner.hash) banner = null;
    } catch {
      // The endpoint is optional. If storage is blocked, keep the banner visible.
    }
  });

  function dismiss() {
    if (!banner) return;
    try {
      localStorage.setItem(storageKey, banner.hash);
    } catch {
      // Dismiss for this page even when storage is disabled.
    }
    banner = null;
  }
</script>

{#if banner}
  <section
    aria-label="Welcome banner"
    class="alert alert-info alert-horizontal shrink-0 rounded-none"
  >
    <div
      class="markdown prose prose-sm min-w-0 max-w-none max-h-[30vh] overflow-auto wrap-anywhere text-inherit"
    >
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- escaped by renderMarkdown and sanitized by DOMPurify -->
      {@html DOMPurify.sanitize(
        renderMarkdown(banner.markdown, { remoteImages: true }),
      )}
    </div>
    <button class="btn btn-sm btn-ghost justify-self-end" onclick={dismiss}>
      Dismiss
    </button>
  </section>
{/if}
