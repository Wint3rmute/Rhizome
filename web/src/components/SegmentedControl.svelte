<script lang="ts" generics="V extends string">
  // Two to four modes on a sunken track (app.css `.seg`): the chosen one is a
  // raised `surface` segment, and each segment reports itself as pressed.
  // `tip` explains a disabled segment on hover.
  import type { HTMLAttributes } from "svelte/elements";

  interface Option {
    value: V;
    label: string;
    disabled?: boolean;
    tip?: string | undefined;
  }

  interface Props extends Omit<HTMLAttributes<HTMLDivElement>, "onchange"> {
    options: readonly Option[];
    value: V;
    onchange: (value: V) => void;
    /** Stretch across the container, segments sharing the width. */
    fill?: boolean;
    /** `md` matches a 36px field beside it (a toolbar's search). */
    size?: "sm" | "md";
  }

  let {
    options,
    value,
    onchange,
    fill = false,
    size = "sm",
    class: className = "",
    ...rest
  }: Props = $props();
</script>

<div
  role="group"
  class="seg {size === 'md' ? 'seg-md' : ''} {fill ? 'w-full' : ''} {className}"
  {...rest}
>
  {#each options as option (option.value)}
    <span
      class="flex {fill ? 'flex-1' : ''} {option.tip
        ? 'tooltip tooltip-bottom'
        : ''}"
      data-tip={option.tip}
    >
      <button
        type="button"
        class="seg-item w-full"
        aria-pressed={value === option.value}
        disabled={option.disabled}
        onclick={() => onchange(option.value)}
      >
        {option.label}
      </button>
    </span>
  {/each}
</div>
