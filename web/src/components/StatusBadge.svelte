<script lang="ts">
  // A Status block (DESIGN.md "Status blocks and tags"): a mono word plus
  // an icon, so a status never depends on colour alone. `status` picks the
  // colour and the icon; `quiet` is the tinted form for dense lists and
  // matrices. The look is `.badge-*` in app.css.
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import { ICON_STROKE_EMPHASIS, builtin } from "../iconHelper";

  type Status = "success" | "warning" | "error" | "neutral";

  let {
    status,
    size = "sm",
    quiet = false,
    class: className = "",
    children,
    ...rest
  }: {
    status: Status;
    size?: "xs" | "sm" | "md";
    quiet?: boolean;
    class?: string;
    children: Snippet;
  } & Omit<HTMLAttributes<HTMLSpanElement>, "class"> = $props();

  const icons = {
    success: builtin("check"),
    warning: builtin("triangle-exclamation-point"),
    error: builtin("x"),
    neutral: builtin("minus"),
  };
  const statusClass = {
    success: "badge-success",
    warning: "badge-warning",
    error: "badge-error",
    neutral: "badge-ghost text-muted",
  };
  const sizeClass = { xs: "badge-xs", sm: "badge-sm", md: "" };
  const iconSize = { xs: "h-2.5 w-2.5", sm: "h-3 w-3", md: "h-3.5 w-3.5" };
</script>

<span
  class="badge {sizeClass[size]} {statusClass[status]} {quiet &&
  status !== 'neutral'
    ? 'badge-soft'
    : ''} {className}"
  data-status={status}
  {...rest}
>
  <Icon
    icon={icons[status]}
    class="shrink-0 {iconSize[size]}"
    strokeWidth={ICON_STROKE_EMPHASIS}
  />
  {@render children()}
</span>
