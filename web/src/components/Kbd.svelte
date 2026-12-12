<script lang="ts">
  // A key hint after a control's label: the shortcut's display form
  // (`⌘K`, `F`) as an extra-small `.kbd` (muted, from app.css). Pass a
  // registry `shortcut` or the `keys` text itself; other attributes
  // (title, data-testid) go to the <kbd>. It is hidden from assistive
  // tech: the control's `aria-keyshortcuts` announces the key, and the
  // hint would otherwise end up in the control's accessible name.
  import type { HTMLAttributes } from "svelte/elements";
  import { shortcutHint, type ShortcutId } from "../shortcuts/registry";

  let {
    shortcut,
    keys,
    class: className = "",
    ...rest
  }: {
    shortcut?: ShortcutId;
    keys?: string;
    class?: string;
  } & Omit<HTMLAttributes<HTMLElement>, "class"> = $props();

  let text = $derived(shortcut ? shortcutHint(shortcut) : (keys ?? ""));
</script>

<kbd class="kbd kbd-xs shrink-0 {className}" aria-hidden="true" {...rest}>
  {text}
</kbd>
