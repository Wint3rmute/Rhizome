<script lang="ts">
  import Icon from "./Icon.svelte";
  import {
    ICON_STROKE_EMPHASIS,
    builtin,
    type ResolvedIcon,
  } from "../iconHelper";

  const closeIcon = builtin("x");
  // The design system's Toast: a `surface` card that floats at the top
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

  const markIcons: Record<ToastLevel, ResolvedIcon> = {
    info: builtin("info"),
    warning: builtin("triangle-exclamation-point"),
    error: builtin("x"),
    success: builtin("check"),
  };
</script>

<div
  class="fixed right-4 top-12 z-50 flex w-[340px] max-w-[calc(100vw-2rem)] flex-col items-stretch gap-2"
  aria-live="polite"
>
  {#each state.toasts as toast (toast.id)}
    <div role="alert" class="toast-card" data-level={toast.level}>
      <span class="toast-mark {markClasses[toast.level]}" aria-hidden="true">
        <Icon
          icon={markIcons[toast.level]}
          strokeWidth={ICON_STROKE_EMPHASIS}
        />
      </span>
      <span class="min-w-0 flex-1">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- html is escaped by renderMarkdownInline (see markdownRenderer.ts) -->
        {@html renderMarkdownInline(toast.message)}
      </span>
      {#if toast.action}
        <button
          type="button"
          class="btn btn-sm shrink-0"
          onclick={() => void state.act(toast.id)}
        >
          {toast.action.label}
        </button>
      {/if}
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
  .toast-mark :global(svg) {
    width: 14px;
    height: 14px;
  }
</style>
