<script lang="ts">
  // An on/off button in a toolbar. Its label stays the same in both states
  // ("Snap", "Grid") and `aria-pressed` carries the state, so a screen
  // reader says "Grid, toggle button, pressed" and the button never
  // changes width. Pressed, it is a `btn-primary` cell; `ontoggle` flips
  // the state the caller owns. `shortcut` adds
  // the key as a Kbd after the label, and to the tooltip and
  // `aria-keyshortcuts`. `iconOnly` shows just the `icon` snippet in a
  // square cell, with `label` as the accessible name.
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Kbd from "./Kbd.svelte";
  import { ariaKeyShortcuts, shortcutHint } from "../shortcuts/registry";
  import type { ShortcutId } from "../shortcuts/registry";

  let {
    pressed,
    label,
    title,
    shortcut,
    ontoggle,
    iconOnly = false,
    class: className = "",
    icon,
    ...rest
  }: {
    pressed: boolean;
    label: string;
    title: string;
    shortcut?: ShortcutId;
    ontoggle: () => void;
    /** Show only `icon`; `label` becomes the accessible name. */
    iconOnly?: boolean;
    class?: string;
    icon?: Snippet;
  } & Omit<
    HTMLButtonAttributes,
    "class" | "title" | "aria-pressed" | "onclick"
  > = $props();
</script>

<button
  type="button"
  class="btn btn-sm {pressed ? 'btn-primary' : 'btn-ghost'} {iconOnly
    ? 'toolbar-icon-cell'
    : ''} {className}"
  aria-label={iconOnly ? label : undefined}
  title={shortcut ? `${title} (${shortcutHint(shortcut)})` : title}
  aria-pressed={pressed}
  aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined}
  onclick={ontoggle}
  {...rest}
>
  {@render icon?.()}
  {#if !iconOnly}
    {label}
    {#if shortcut}<Kbd {shortcut} />{/if}
  {/if}
</button>
