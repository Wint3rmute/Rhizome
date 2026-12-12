<script lang="ts">
  // The problem with a field, under it: 12/16 in the error ink. Give it an
  // `id` and point the field's `aria-describedby` at it. `role="alert"`
  // by default, so a screen reader announces it when it appears.
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  let {
    class: className = "",
    children,
    ...rest
  }: {
    class?: string;
    children: Snippet;
  } & Omit<HTMLAttributes<HTMLParagraphElement>, "class"> = $props();
</script>

<p class="field-error {className}" role="alert" {...rest}>
  {@render children()}
</p>
