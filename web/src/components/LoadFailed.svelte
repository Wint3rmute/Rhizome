<script lang="ts">
  // LoadFailed README: what a page shows when the server did not answer the
  // request it needs first, with a button to ask again.
  import { builtin } from "../iconHelper";
  import EmptyState from "./EmptyState.svelte";

  let { what, retry }: { what: string; retry: () => void } = $props();
</script>

<div class="flex-1 flex items-center justify-center p-4">
  <EmptyState
    testid="load-failed"
    tone="error"
    icon={builtin("server-off")}
    title={`Couldn't load ${what}`}
    description="The Rhizome server is not answering."
  >
    {#snippet actions()}
      <button type="button" class="btn btn-primary" onclick={retry}>
        Try again
      </button>
    {/snippet}
  </EmptyState>
</div>
