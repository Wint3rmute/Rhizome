<script lang="ts">
  // One muted sentence where a list, tab or panel has nothing to show
  // ("This protocol declares no messages."). Smaller than EmptyState, which
  // is for whole pages and canvases. `centered` fills its container and
  // centres the sentence, for an empty pane or diagram area.
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  let {
    centered = false,
    class: className = "",
    children,
    ...rest
  }: {
    centered?: boolean;
    class?: string;
    children: Snippet;
  } & Omit<HTMLAttributes<HTMLDivElement>, "class"> = $props();
</script>

<div
  class="empty-hint {centered ? 'empty-hint-centered' : ''} {className}"
  {...rest}
>
  {@render children()}
</div>
