<script lang="ts">
  // One entry of an accordion list (history lists, the realizations in the
  // connection inspector): an icon for what kind of thing it is and a summary.
  // With `details` it is closed until asked for; entries of one list share an
  // `accordion` name, so only one is open at a time.
  import type { Snippet } from "svelte";
  import type { HTMLLiAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  let {
    icon,
    iconClass = "text-muted",
    size = "md",
    accordion,
    testid,
    open = false,
    summary,
    marker,
    tail,
    details,
    ...rest
  }: {
    /** Lucide name. */
    icon: string;
    /** Colour of the icon, when it reports a state. */
    iconClass?: string;
    /**
     * `sm` fits a side panel, in a list that spans the panel's full width: the
     * row brings the panel's 16px padding itself, so its icon and arrow line up
     * with the content above and below.
     */
    size?: "sm" | "md";
    accordion: string;
    testid: string;
    /** Whether it starts open. */
    open?: boolean;
    summary: Snippet;
    marker?: Snippet | undefined;
    tail?: Snippet | undefined;
    details?: Snippet | undefined;
  } & HTMLLiAttributes = $props();

  const sizes = {
    sm: {
      head: "gap-2 py-2 ps-4 pe-10",
      icon: "mt-px h-3.5 w-3.5",
      arrow: "after:end-5",
      details: "space-y-3 ps-9.5 pe-4 pt-1 pb-3",
    },
    md: {
      head: "gap-3 py-3 ps-4 pe-12",
      icon: "mt-0.5 h-4 w-4",
      arrow: "",
      details: "space-y-2 ps-11 pe-4",
    },
  };
  let look = $derived(sizes[size]);
</script>

{#snippet head()}
  {#if !marker}
    <Icon icon={builtin(icon)} class="shrink-0 {look.icon} {iconClass}" />
  {/if}
  <span class="block min-w-0 flex-1">{@render summary()}</span>
{/snippet}

<li data-testid={testid} {...rest}>
  {@render marker?.()}
  {#if details}
    <details
      class="collapse collapse-arrow open:overflow-visible outline-none!"
      name={accordion}
      {open}
    >
      <summary
        class="collapse-title flex min-h-0 items-start font-normal after:text-muted hover:bg-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) {look.head} {look.arrow}"
      >
        {@render head()}
      </summary>
      <div class="collapse-content {look.details}">
        {@render details()}
      </div>
    </details>
  {:else}
    <div class="flex items-start {look.head}">
      {@render head()}
    </div>
  {/if}
  {@render tail?.()}
</li>

<style>
  /* daisyUI flips the arrow of an open item only when motion is welcome. With
     reduced motion it has to flip too, just without the turn. */
  details[open] > summary::after {
    transform: translateY(-50%) rotate(225deg);
  }
</style>
