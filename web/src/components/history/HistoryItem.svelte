<script lang="ts">
  // One entry of a history list (Overview activity, History page, audit
  // trail): an icon for what kind of thing happened and a summary. With
  // `details` it is an accordion item, closed until asked for; entries of one
  // list share an `accordion` name, so only one is open at a time.
  import type { Snippet } from "svelte";
  import type { HTMLLiAttributes } from "svelte/elements";
  import Icon from "../Icon.svelte";
  import { builtin } from "../../iconHelper";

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
        class="collapse-title flex min-h-0 items-start gap-3 py-3 ps-4 font-normal after:text-muted focus-visible:outline-2 focus-visible:-outline-offset-2"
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
