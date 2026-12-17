<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import type { Snippet } from "svelte";
  import EmptyState from "./EmptyState.svelte";
  import { builtin } from "../iconHelper";

  // Pages that need a wide window and a mouse (Modeling, Code) render this
  // notice on a phone instead of their workspace. `sm` is the phone
  // breakpoint; a narrow desktop window still gets the workspace.
  let {
    page,
    children,
  }: {
    /** Page name used in the notice, e.g. "Modeling". */
    page: string;
    children: Snippet;
  } = $props();

  const desktop = new MediaQuery("(min-width: 40rem)");
  const monitorIcon = builtin("monitor");
</script>

{#if desktop.current}
  {@render children()}
{:else}
  <div class="flex-1 flex items-center justify-center p-4">
    <EmptyState
      icon={monitorIcon}
      title={`${page} is not available on mobile`}
      description={`${page} will not work on a mobile phone. Please use a computer.`}
    />
  </div>
{/if}
