<script lang="ts">
  // The floating list under a search field (icon search, tag suggestions,
  // the Create Component pickers). It opens in the browser's top layer
  // (`popover="manual"`), so no scrolling pane or modal body around the field
  // can clip it, and is placed with fixed coordinates under its anchor,
  // following it while anything scrolls or the window resizes. When there is
  // not enough room below the anchor it opens above instead.
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  interface Props extends HTMLAttributes<HTMLElement> {
    /** The field the list hangs under; its width is the list's width. */
    anchor: HTMLElement | null;
    open: boolean;
    /** `ul` for a listbox of options, `div` for a panel with its own search. */
    tag?: "ul" | "div";
    /** Tallest the list grows before it scrolls, in px (Tailwind `max-h-48`). */
    maxHeight?: number;
    element?: HTMLElement | null;
    children: Snippet;
  }

  let {
    anchor,
    open,
    tag = "ul",
    maxHeight = 192,
    element = $bindable(null),
    children,
    class: className = "",
    ...rest
  }: Props = $props();

  /** Gap between the anchor and the list (Tailwind `mt-1`). */
  const GAP = 4;
  /** Keep the list this far off the viewport edge. */
  const MARGIN = 8;

  let place = $state({ top: 0, left: 0, width: 0, height: 0 });

  function reposition(): void {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - GAP - MARGIN;
    const above = rect.top - GAP - MARGIN;
    const natural = Math.min(maxHeight, element?.scrollHeight ?? maxHeight);
    const flip = below < natural && above > below;
    const height = Math.max(0, Math.min(maxHeight, flip ? above : below));
    const shown = Math.min(height, natural);
    place = {
      top: flip ? rect.top - GAP - shown : rect.bottom + GAP,
      left: rect.left,
      width: rect.width,
      height,
    };
  }

  $effect(() => {
    if (!open || !element || !anchor) return;
    const popup = element;
    reposition();
    if (!popup.matches(":popover-open")) popup.showPopover();
    // Capture phase: a scroll in any pane (not just the window) moves the
    // anchor.
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    const observer = new ResizeObserver(reposition);
    observer.observe(anchor);
    observer.observe(popup);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
      observer.disconnect();
      if (popup.isConnected && popup.matches(":popover-open")) {
        popup.hidePopover();
      }
    };
  });
</script>

{#if open}
  <svelte:element
    this={tag}
    bind:this={element}
    popover="manual"
    class="suggestion-popup {className}"
    style:top="{place.top}px"
    style:left="{place.left}px"
    style:width="{place.width}px"
    style:max-height="{place.height}px"
    {...rest}
  >
    {@render children()}
  </svelte:element>
{/if}

<style>
  /* Undo the UA popover box (centred, inset 0, its own colours). `:where`
     keeps this at zero specificity so the caller's classes still win. */
  :where(.suggestion-popup) {
    position: fixed;
    inset: auto;
    margin: 0;
    color: inherit;
  }
</style>
