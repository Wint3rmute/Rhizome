<script lang="ts">
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { toastState } from "../../ToastState.svelte";
  import { accountClient, setAccount } from "../../account/accountState.svelte";
  import type { AccountClient } from "../../account/account";

  // `/setup#<token>`: claims a new instance. While it has no admin, the
  // server prints this one-time link to its log on every start; opening it
  // creates the first admin account and signs this browser in as it.
  interface Props {
    /** The token from the link's fragment, or "" when there is none. */
    token: string;
    /** Talks to the server; the shared client by default. */
    client?: AccountClient;
  }

  let { token, client = accountClient() }: Props = $props();

  let handle = $state("");
  let displayName = $state("");
  let busy = $state(false);
  let failure = $state<string | null>(null);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    busy = true;
    failure = null;
    try {
      const admin = await client.setup(token, handle.trim(), displayName);
      setAccount(admin);
      toastState.show(
        `Welcome, ${admin.displayName}: you are the admin.`,
        "success",
      );
      await goto(resolve("/projects"));
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex-1 h-full w-full bg-base-100 overflow-y-auto">
  <div class="max-w-md mx-auto px-4 py-12" data-testid="setup-page">
    <div class="card bg-base-200 shadow-(--shadow-overlay)">
      <div class="card-body gap-4">
        <h1 class="card-title text-2xl">Set up Rhizome</h1>
        {#if token === ""}
          <p class="text-base-content/70">
            This page needs the one-time setup link the server prints to its log
            while it has no admin. Open that link to continue.
          </p>
        {:else}
          <p class="text-base-content/70">
            Create the first admin account. Admins manage the instance and its
            accounts. The link works once.
          </p>
          <form class="flex flex-col gap-3" onsubmit={submit}>
            <label class="form-control">
              <span class="label-text text-sm mb-1">Username</span>
              <input
                class="input w-full font-mono"
                bind:value={handle}
                placeholder="ada"
                required
                maxlength="39"
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                autocomplete="username"
              />
              <span class="text-xs text-base-content/60 mt-1">
                Lowercase letters and digits, joined by single hyphens. Your
                projects live at /projects/&lt;username&gt;/….
              </span>
            </label>
            <label class="form-control">
              <span class="label-text text-sm mb-1">Display name</span>
              <input
                class="input w-full"
                bind:value={displayName}
                placeholder="Ada Lovelace"
                required
                maxlength="100"
                autocomplete="name"
              />
            </label>
            {#if failure}
              <div role="alert" class="alert alert-error text-sm">
                {failure}
              </div>
            {/if}
            <button class="btn btn-primary" type="submit" disabled={busy}>
              Create the admin account
            </button>
          </form>
        {/if}
      </div>
    </div>
  </div>
</div>
