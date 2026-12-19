<!-- The scroll container and content column every sidebar page sits in.
     One width for all of them, so switching pages never makes the content
     jump sideways: change `max-w-4xl` here, nowhere else. Pages bring their
     own heading and content. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { testid, children }: { testid?: string; children: Snippet } = $props();
</script>

<div
  class="flex-1 min-h-0 w-full bg-base-100 overflow-y-auto [scrollbar-gutter:stable]"
>
  <div
    class="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6"
    data-testid={testid}
  >
    {@render children()}
  </div>
</div>
