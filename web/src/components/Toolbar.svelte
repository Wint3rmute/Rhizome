<script lang="ts">
  // A canvas toolbar (DESIGN.md "Full-height cells"): flush cells split by
  // hairlines, each filling the strip's height. `floating` draws the 40px
  // overlay frame (surface, line border, overlay shadow) used over the
  // diagram canvas; place it with `class` (e.g. `absolute top-2 ...`). The
  // cell rules are `.toolbar` in app.css, so plain `btn`s, `join`s,
  // `select`s and `.toolbar-text` spans inside it line up.
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  let {
    label,
    floating = true,
    class: className = "",
    children,
    ...rest
  }: {
    /** The toolbar's accessible name, e.g. "Diagram tools". */
    label: string;
    floating?: boolean;
    class?: string;
    children: Snippet;
  } & Omit<HTMLAttributes<HTMLDivElement>, "class"> = $props();
</script>

<div
  role="toolbar"
  aria-label={label}
  class="toolbar {floating ? 'toolbar-floating' : ''} {className}"
  {...rest}
>
  {@render children()}
</div>
