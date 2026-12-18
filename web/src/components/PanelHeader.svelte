<script lang="ts">
  // The 36px header strip of a pane, card or panel (DESIGN.md "Panes"):
  // the title in Title Small (Inter 15/22 600, ink), optional `meta` right
  // after it (a file name, a count), and icon-only `actions` at the right
  // end. `inset="pane"` is the tight side-pane padding (12px left, 6px
  // right, so icon buttons sit near the edge); `inset="card"` is 16px on
  // both sides. The look is `.panel-header` in app.css.
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  let {
    title,
    id,
    level = 2,
    inset = "card",
    bordered = true,
    class: className = "",
    leading,
    meta,
    actions,
    ...rest
  }: {
    title: string;
    id?: string;
    level?: 1 | 2 | 3;
    inset?: "pane" | "card";
    bordered?: boolean;
    class?: string;
    leading?: Snippet;
    meta?: Snippet;
    actions?: Snippet;
  } & Omit<HTMLAttributes<HTMLElement>, "class" | "title" | "id"> = $props();
</script>

<header
  class="panel-header panel-header-{inset} {bordered
    ? 'border-b border-line'
    : ''} {className}"
  {...rest}
>
  {@render leading?.()}
  <svelte:element
    this={`h${level}`}
    {id}
    class="title panel-header-title {meta ? '' : 'flex-1'}"
  >
    {title}
  </svelte:element>
  {@render meta?.()}
  {#if actions}
    <div class="ml-auto flex shrink-0 items-center gap-1">
      {@render actions()}
    </div>
  {/if}
</header>
