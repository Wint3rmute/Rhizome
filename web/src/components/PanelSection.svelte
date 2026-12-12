<script lang="ts">
  // A titled group inside a pane or inspector (Diagrams, Connections,
  // Filters, Realization, ...): a small muted heading, optional `actions`
  // on its right (an add button, a status), then the content. `divided`
  // draws a hairline above it to separate it from the previous group. The
  // heading is `.panel-section-title` in app.css, which headings that sit
  // inside other layouts can use directly.
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  let {
    title,
    level = 3,
    divided = false,
    class: className = "",
    actions,
    children,
    ...rest
  }: {
    title: string;
    level?: 2 | 3 | 4;
    divided?: boolean;
    class?: string;
    actions?: Snippet;
    children: Snippet;
  } & Omit<HTMLAttributes<HTMLElement>, "class" | "title"> = $props();
</script>

<section
  class="panel-section {divided ? 'panel-section-divided' : ''} {className}"
  {...rest}
>
  <div class="panel-section-head">
    <svelte:element this={`h${level}`} class="panel-section-title">
      {title}
    </svelte:element>
    {#if actions}
      <div class="flex shrink-0 items-center gap-1">{@render actions()}</div>
    {/if}
  </div>
  {@render children()}
</section>
