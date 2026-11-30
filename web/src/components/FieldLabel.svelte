<script lang="ts">
  // The small uppercase label above a form field (Field README): muted,
  // tracked, with a red asterisk when the field is required.
  import type { Snippet } from "svelte";

  let {
    for: htmlFor,
    required = false,
    children,
  }: { for: string; required?: boolean; children: Snippet } = $props();

  // The space travels with the asterisk: whitespace left after the label
  // text would end up in the field's accessible name ("Full name ").
  const ASTERISK = "\u00a0*";
</script>

<label class="label py-1" for={htmlFor}>
  <span
    class="label-text text-xs font-semibold uppercase tracking-wider text-base-content/70"
  >
    {@render children()}{#if required}<span class="text-error-ink">
        {ASTERISK}
      </span>{/if}
  </span>
</label>
