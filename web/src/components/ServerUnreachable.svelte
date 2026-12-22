<script lang="ts">
  // ServerUnreachable README: the whole page while the server this build
  // belongs to does not answer at start-up. Nothing else renders, so nobody
  // can start work that would have nowhere to go. It tries again on its own,
  // ever less often, and at once on the button.
  import { onMount } from "svelte";
  import { invalidateAll } from "$app/navigation";
  import { builtin } from "../iconHelper";
  import EmptyState from "./EmptyState.svelte";

  const RETRY_MS = 2_000;
  const RETRY_MAX_MS = 30_000;

  let trying = $state(false);
  let delay = RETRY_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone = false;

  // Loads the root layout again; when the server answers, that replaces
  // this component with the page.
  async function retry(): Promise<void> {
    if (trying) return;
    clearTimeout(timer);
    trying = true;
    try {
      await invalidateAll();
    } finally {
      trying = false;
      schedule();
    }
  }

  function schedule(): void {
    if (gone) return;
    timer = setTimeout(() => void retry(), delay);
    delay = Math.min(delay * 2, RETRY_MAX_MS);
  }

  onMount(() => {
    schedule();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  });
</script>

<main
  class="h-screen w-screen flex items-center justify-center bg-base-100 p-4 text-base-content"
>
  <EmptyState
    testid="server-unreachable"
    tone="error"
    icon={builtin("server-off")}
    title="Can't reach the Rhizome server"
    description="Your projects are kept on the server. This page opens on its own once the server answers."
  >
    {#snippet actions()}
      <button
        type="button"
        class="btn btn-primary"
        disabled={trying}
        onclick={() => void retry()}
      >
        {trying ? "Trying…" : "Try again"}
      </button>
    {/snippet}
  </EmptyState>
</main>
