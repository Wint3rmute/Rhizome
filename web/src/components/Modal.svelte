<script lang="ts">
  // The dialog frame every modal shares (Modal README): a scrim that closes
  // on a click outside the box, Escape to close, the box with its title row
  // and ✕ button, the body, and a footer. Presentation only: the caller owns
  // the open state, the body and what the actions do.
  //
  // The footer is usually `confirm`: an outlined Cancel (closes) and the
  // primary action, both 44px (DESIGN.md "Modals"), the action solid accent
  // or, with `tone: "danger"`, solid error. Pass `actions` instead for a
  // footer of another shape.
  //
  // Escape is a window listener, not the backdrop's own onkeydown, so it
  // dismisses even when focus never entered the dialog (the button that
  // opened it keeps focus). A field that uses Escape itself (an open
  // suggestion list) stops its propagation first.
  import type { Snippet } from "svelte";
  import { builtin } from "../iconHelper";
  import Icon from "./Icon.svelte";

  interface Props {
    open: boolean;
    onclose: () => void;
    /** The title row's text; also the dialog's accessible name. */
    title: string;
    /** A title with markup (a glyph before the text); replaces `title`. */
    heading?: Snippet;
    testid?: string;
    width?: "md" | "lg" | "2xl";
    /** Destructive confirmation: opens with the hazard band (Netrunner only). */
    danger?: boolean;
    /** Accessible name of the ✕ button; without it, its title names it. */
    closeLabel?: string;
    /** Keys on the dialog itself (e.g. Enter to submit from a field). */
    onkeydown?: (event: KeyboardEvent) => void;
    /** Keys anywhere while open, after Escape (e.g. Enter/Delete to confirm). */
    onwindowkeydown?: (event: KeyboardEvent) => void;
    /** The standard footer: Cancel plus this action. */
    confirm?: {
      label: string;
      onclick: () => void;
      disabled?: boolean;
      tone?: "primary" | "danger";
      testid?: string;
      /** Focus the action on open, so Enter confirms. */
      autofocus?: boolean;
    };
    children: Snippet;
    actions?: Snippet;
  }

  let {
    open,
    onclose,
    title,
    heading,
    testid,
    width = "lg",
    danger = false,
    closeLabel,
    onkeydown,
    onwindowkeydown,
    confirm,
    children,
    actions,
  }: Props = $props();

  const closeIcon = builtin("x");
  const WIDTH = { md: "max-w-md", lg: "max-w-lg", "2xl": "max-w-2xl" };

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onclose();
      return;
    }
    onwindowkeydown?.(event);
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if open}
  <div
    class="modal modal-open z-50 bg-scrim backdrop-blur-xs flex items-center justify-center cursor-pointer"
    role="dialog"
    aria-modal="true"
    aria-label={title}
    data-testid={testid}
    tabindex="-1"
    onclick={(e) => {
      if (e.target === e.currentTarget) onclose();
    }}
    {onkeydown}
  >
    <div
      class="modal-box {WIDTH[
        width
      ]} bg-base-100 border border-base-300 shadow-(--shadow-overlay) p-6 max-h-[90vh] flex flex-col cursor-default"
    >
      {#if danger}
        <!-- Motifs README: destructive confirmations carry the hazard band. -->
        <div class="hazard -mx-6 -mt-6 mb-4" aria-hidden="true"></div>
      {/if}
      <div
        class="flex items-center justify-between pb-3 border-b border-base-300"
      >
        <h3 class="font-bold text-lg flex items-center gap-2">
          {#if heading}{@render heading()}{:else}{title}{/if}
        </h3>
        <button
          onclick={onclose}
          class="btn btn-sm btn-ghost btn-circle"
          title="Close (Esc)"
          aria-label={closeLabel}
        >
          <Icon icon={closeIcon} class="h-3.5 w-3.5" />
        </button>
      </div>

      {@render children()}

      {#if actions || confirm}
        <div class="modal-action border-t border-base-300 pt-3 mt-0">
          {#if actions}
            {@render actions()}
          {:else if confirm}
            <button type="button" onclick={onclose} class="btn btn-lg">
              Cancel
            </button>
            <!-- svelte-ignore a11y_autofocus -->
            <button
              type="button"
              autofocus={confirm.autofocus}
              onclick={confirm.onclick}
              disabled={confirm.disabled}
              class="btn btn-lg {confirm.tone === 'danger'
                ? 'btn-error'
                : 'btn-primary'}"
              data-testid={confirm.testid}
            >
              {confirm.label}
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}
