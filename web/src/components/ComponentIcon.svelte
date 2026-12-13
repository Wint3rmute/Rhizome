<script lang="ts">
  // A component's icon in its model colour: the one place the icon and
  // colour rules live, for every tree, card and header that shows a
  // component. The colour is the component's own (`color` in the model,
  // inherited from its parent in the compiler); without one the icon
  // follows `defaultClass`. A component with no icon, or one Lucide does not
  // know, draws the `package` placeholder (DESIGN.md), unless `fallback` is
  // off. `size`: sm 14px for trees and lists, md 16px for cards, lg 20px
  // for section headers.
  import {
    ICON_STROKE_UI,
    UNKNOWN_ICON_NAME,
    builtin,
    resolveModelIcon,
  } from "../iconHelper";
  import { colorToSvgStroke } from "../routes/projects/[namespace]/[project]/modeling/visuals";
  import Icon from "./Icon.svelte";

  let {
    icon,
    color,
    fallback = true,
    size = "sm",
    strokeWidth = ICON_STROKE_UI,
    defaultClass = "text-base-content",
    class: className = "",
    ...rest
  }: {
    icon?: string | null | undefined;
    color?: string | undefined;
    /** Draw the `package` placeholder when there is no (known) icon. */
    fallback?: boolean;
    size?: "sm" | "md" | "lg";
    strokeWidth?: number;
    /** Colour class used when the component has no colour. */
    defaultClass?: string;
    class?: string;
    [key: string]: unknown;
  } = $props();

  const placeholder = builtin(UNKNOWN_ICON_NAME);
  const sizeClass = { sm: "h-3.5 w-3.5", md: "h-4 w-4", lg: "h-5 w-5" };

  let resolved = $derived(
    resolveModelIcon(icon)?.icon ?? (fallback ? placeholder : null),
  );
  let stroke = $derived(colorToSvgStroke(color));
</script>

{#if resolved}
  <Icon
    icon={resolved}
    {strokeWidth}
    class="{sizeClass[size]} shrink-0 {stroke ? '' : defaultClass} {className}"
    style={stroke ? `color: ${stroke}` : undefined}
    {...rest}
  />
{/if}
