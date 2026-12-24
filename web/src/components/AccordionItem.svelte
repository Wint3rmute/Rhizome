<script lang="ts">
  // One entry of an accordion list (Overview activity, History page, audit
  // trail): an icon for what kind of thing it is and a summary. With `details`
  // it is closed until asked for; entries of one list share an `accordion`
  // name, so only one is open at a time.
  import type { Snippet } from "svelte";
  import type { HTMLLiAttributes } from "svelte/elements";
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  let {
    icon,
    accordion,
    testid,
    summary,
    details,
    ...rest
  }: {
    /** Lucide name. */
    icon: string;
    accordion: string;
    testid: string;
    summary: Snippet;
    details?: Snippet | undefined;
  } & HTMLLiAttributes = $props();
</script>

{#snippet head()}
  <Icon icon={builtin(icon)} class="mt-0.5 h-4 w-4 shrink-0 text-muted" />
  <span class="block min-w-0 flex-1">{@render summary()}</span>
{/snippet}

<li data-testid={testid} {...rest}>
  {#if details}
    <details
      class="collapse collapse-arrow open:overflow-visible outline-none!"
      name={accordion}
    >
      <summary
        class="collapse-title flex min-h-0 items-start gap-3 py-3 ps-4 font-normal after:text-muted hover:bg-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)"
      >
        {@render head()}
      </summary>
      <div class="collapse-content space-y-2 ps-11 pe-4">
        {@render details()}
      </div>
    </details>
  {:else}
    <div class="flex items-start gap-3 py-3 ps-4 pe-12">
      {@render head()}
    </div>
  {/if}
</li>

<style>
  /* daisyUI flips the arrow of an open item only when motion is welcome. With
     reduced motion it has to flip too, just without the turn. */
  details[open] > summary::after {
    transform: translateY(-50%) rotate(225deg);
  }
</style>
