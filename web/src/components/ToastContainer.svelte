<script lang="ts">
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  const closeIcon = builtin("x");
  // The design system's Toast: a `surface` card that floats at the bottom
  // right, with the level as a solid square mark on the left (the same marks
  // as Status; info is an ink outline), the message in ink, and a dismiss
  // button. How long each level stays is ToastState's job.
  import {
    type ToastLevel,
    type ToastState,
    toastState,
  } from "../ToastState.svelte";
  import { renderMarkdownInline } from "./markdownRenderer";

  let { state = toastState }: { state?: ToastState } = $props();

  const markClasses: Record<ToastLevel, string> = {
    info: "status-none",
    warning: "status-warn",
    error: "status-err",
    success: "status-ok",
  };

  // Lucide glyphs (ISC): info, triangle-exclamation-point, x, check.
  const markPaths: Record<ToastLevel, string[]> = {
    info: ["M12 16v-4", "M12 8h.01"],
    warning: [
      "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
      "M12 9v4",
      "M12 17h.01",
    ],
    error: ["M18 6 6 18", "m6 6 12 12"],
    success: ["M20 6 9 17l-5-5"],
  };
</script>

<div
  class="fixed right-4 bottom-12 z-50 flex w-[340px] max-w-[calc(100vw-2rem)] flex-col items-stretch gap-2"
  aria-live="polite"
>
  {#each state.toasts as toast (toast.id)}
    <div role="alert" class="toast-card" data-level={toast.level}>
      <span class="toast-mark {markClasses[toast.level]}" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          {#if toast.level === "info"}
            <circle cx="12" cy="12" r="10" />
          {/if}
          {#each markPaths[toast.level] as d (d)}
            <path {d} />
          {/each}
        </svg>
      </span>
      <span class="min-w-0 flex-1">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- html is escaped by renderMarkdownInline (see markdownRenderer.ts) -->
        {@html renderMarkdownInline(toast.message)}
      </span>
      <button
        type="button"
        class="btn btn-ghost btn-sm btn-square shrink-0"
        aria-label="Dismiss notification"
        title="Dismiss"
        onclick={() => state.dismiss(toast.id)}
      >
        <Icon icon={closeIcon} class="h-3.5 w-3.5" />
      </button>
    </div>
  {/each}
</div>

<style>
  .toast-card {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem;
    background: var(--surface);
    color: var(--ink);
    border: var(--hairline) solid var(--line-strong);
    box-shadow: var(--shadow-overlay);
    font-size: 14px;
    line-height: 20px;
  }
  .toast-mark {
    flex: none;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
  }
  .toast-mark svg {
    width: 14px;
    height: 14px;
  }
</style>
