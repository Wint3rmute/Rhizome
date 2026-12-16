<script lang="ts">
  import PageTrail from "../PageTrail.svelte";
  import { resolve } from "$app/paths";
  import { dialogState } from "../../DialogState.svelte";
  import { toastState } from "../../ToastState.svelte";
  import AccountName from "./AccountName.svelte";
  import { accountClient, getAccount } from "../../account/accountState.svelte";
  import type { Account, AccountClient } from "../../account/account";

  // `/admin/users`: every account on the instance, for admins. Deactivating
  // an account stops its sessions and access tokens at once; its name stays
  // wherever it appears, with a "deactivated" badge. Reactivating lets it
  // sign in again (with a new sign-in link from `rhizome users`).
  interface Props {
    /** Talks to the server; the shared client by default. */
    client?: AccountClient;
    /** The accounts shown first. Absent: read from the server. */
    users?: Account[] | null;
    /** Who is looking. Absent: the signed-in account. */
    me?: Account | null;
  }

  let {
    client = accountClient(),
    users = null,
    me = undefined,
  }: Props = $props();

  let viewer = $derived(me === undefined ? getAccount() : me);
  // svelte-ignore state_referenced_locally
  let list = $state<Account[]>(users ?? []);
  // svelte-ignore state_referenced_locally
  let loading = $state(users === null);

  async function load(): Promise<void> {
    try {
      list = await client.users();
    } catch (error) {
      toastState.show(
        `Could not list the accounts: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (users === null && viewer?.isAdmin === true) void load();
  });

  async function setActive(user: Account, active: boolean): Promise<void> {
    if (!active) {
      const confirmed = await dialogState.confirm({
        title: "Deactivate account",
        message: `Deactivate ${user.displayName} (@${user.handle})? They are signed out everywhere, their access tokens stop working, and they cannot sign in until you reactivate them. Nothing is erased.`,
        confirmLabel: "Deactivate",
        danger: true,
      });
      if (!confirmed) return;
    }
    try {
      const changed = await client.setActive(user.handle, active);
      list = list.map((each) =>
        each.handle === changed.handle ? changed : each,
      );
      toastState.show(
        `${changed.displayName} is ${active ? "active again" : "deactivated"}.`,
        "success",
      );
    } catch (error) {
      toastState.show(
        `Could not change the account: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    }
  }
</script>

<div class="flex-1 h-full w-full bg-base-100 overflow-y-auto">
  <div
    class="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6"
    data-testid="users-admin-page"
  >
    <PageTrail href={resolve("/admin")} parent="Admin area" current="Users" />
    <h1 class="text-2xl font-semibold text-base-content">Users</h1>
    {#if viewer?.isAdmin !== true}
      <div role="alert" class="alert">Only admins can see the accounts.</div>
    {:else if loading}
      <p class="text-base-content/60">Loading…</p>
    {:else}
      <ul class="space-y-2" data-testid="user-list">
        {#each list as user (user.handle)}
          <li
            class="card bg-base-200 flex-row items-center px-4 py-3 gap-4"
            data-testid="user-row"
          >
            <div class="flex-1 min-w-0">
              <AccountName account={user} showHandle />
              <div class="text-xs text-base-content/60 mt-1">
                Joined {new Date(user.createdAt).toLocaleDateString()}
              </div>
            </div>
            {#if user.handle !== viewer.handle}
              {#if user.deactivated}
                <button
                  class="btn btn-ghost btn-sm"
                  onclick={() => setActive(user, true)}
                >
                  Reactivate
                </button>
              {:else}
                <button
                  class="btn btn-ghost btn-sm text-error-ink"
                  onclick={() => setActive(user, false)}
                >
                  Deactivate
                </button>
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>
