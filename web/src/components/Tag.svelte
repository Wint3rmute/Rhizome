<script lang="ts">
  // A Tag (DESIGN.md "Status blocks and tags"): a square label on
  // `surface` with a `line-strong` hairline. `mono` is for tags that hold an
  // identifier from the model (a tag, port or protocol name). `tone="quiet"` drops the
  // fill and softens the outline, for secondary marks such as `leaf` or
  // `proxy`; `tone="strong"` outlines in ink, for the active item of a set.
  // With `onremove`, a small remove button follows the text; it stops the
  // click so a surrounding field keeps its focus handling.
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";
  import IconButton from "./IconButton.svelte";
  import { builtin } from "../iconHelper";

  const removeIcon = builtin("x");

  let {
    size = "sm",
    tone = "default",
    onremove,
    removeLabel = "Remove",
    disabled = false,
    mono = false,
    class: className = "",
    children,
    ...rest
  }: {
    size?: "xs" | "sm" | "md";
    tone?: "default" | "quiet" | "strong";
    onremove?: () => void;
    removeLabel?: string;
    disabled?: boolean;
    mono?: boolean;
    class?: string;
    children: Snippet;
  } & Omit<HTMLAttributes<HTMLSpanElement>, "class"> = $props();

  const sizeClass = { xs: "badge-xs", sm: "badge-sm", md: "" };
  const toneClass = {
    default: "",
    quiet: "badge-ghost",
    strong: "border-base-content",
  };
</script>

<span
  class="badge normal-case {sizeClass[size]} {toneClass[tone]} {mono
    ? 'font-mono'
    : ''} {className}"
  {...rest}
>
  {@render children()}
  {#if onremove}
    <IconButton
      icon={removeIcon}
      label={removeLabel}
      size="xs"
      tone="danger"
      {disabled}
      onclick={(event) => {
        event.stopPropagation();
        onremove();
      }}
    />
  {/if}
</span>
