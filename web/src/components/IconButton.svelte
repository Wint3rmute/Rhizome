<script lang="ts">
  // An icon-only button. DESIGN.md: an icon-only control carries an
  // aria-label and a title, so `label` sets both (pass `title` only when
  // the tooltip should say more than the accessible name).
  //
  // `size` is the hit area: xs (16px) for a chip's remove control, sm
  // (20px) for tree and list rows, md (28px) for panel and modal headers.
  // `tone="danger"` turns the icon error on hover, for removing and
  // deleting. `reveal="row"` keeps the button invisible until its row (a
  // `group` or `group/row` ancestor) is hovered or focused, or the button
  // itself takes focus, so a keyboard still reaches it. The look lives in
  // app.css (`.icon-btn`).
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import type { ResolvedIcon } from "../iconHelper";

  let {
    icon,
    label,
    title,
    size = "sm",
    tone = "default",
    reveal = "always",
    class: className = "",
    ...rest
  }: {
    icon: ResolvedIcon;
    label: string;
    title?: string;
    size?: "xs" | "sm" | "md";
    tone?: "default" | "danger";
    reveal?: "always" | "row";
    class?: string;
  } & Omit<HTMLButtonAttributes, "class" | "title"> = $props();
</script>

<button
  type="button"
  class="icon-btn icon-btn-{size} {tone === 'danger'
    ? 'icon-btn-danger'
    : ''} {reveal === 'row' ? 'icon-btn-reveal' : ''} {className}"
  aria-label={label}
  title={title ?? label}
  {...rest}
>
  <Icon {icon} />
</button>
