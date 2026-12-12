<script lang="ts">
  // A component's icon in its model colour: the one place the icon and colour
  // rules live, shared by the Overview tree and the Modeling sidebar tree.
  // The colour is the component's own (`color` in the model, inherited from
  // its parent in the compiler); without one the icon follows `defaultClass`.
  import { builtin, resolveModelIcon } from "../iconHelper";
  import { colorToSvgStroke } from "../routes/projects/[id]/modeling/visuals";
  import Icon from "./Icon.svelte";

  let {
    icon,
    color,
    fallback = false,
    defaultClass = "text-base-content",
    ...rest
  }: {
    icon?: string | undefined;
    color?: string | undefined;
    /** Draw a generic box when the component names no (known) icon. */
    fallback?: boolean;
    /** Colour class used when the component has no colour. */
    defaultClass?: string;
    [key: string]: unknown;
  } = $props();

  const boxIcon = builtin("box");

  let resolved = $derived(
    resolveModelIcon(icon)?.icon ?? (fallback ? boxIcon : null),
  );
  let stroke = $derived(colorToSvgStroke(color));
</script>

{#if resolved}
  <Icon
    icon={resolved}
    class="h-3.5 w-3.5 shrink-0 {stroke ? '' : defaultClass}"
    style={stroke ? `color: ${stroke}` : undefined}
    {...rest}
  />
{/if}
