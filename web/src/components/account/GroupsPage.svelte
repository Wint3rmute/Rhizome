<script lang="ts">
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { toastState } from "../../ToastState.svelte";
  import { SharingClient, type Group } from "../../account/sharing";
  import { getAccount } from "../../account/accountState.svelte";

  // `/groups` (database mode): the groups you are in and, for admins, a
  // form that creates one (only admins create groups). Groups share the
  // username namespace with users and own projects at
  // `/projects/<group>/<slug>`.
  interface Props {
    /** Talks to the server; a fresh client by default. */
    client?: SharingClient;
    /** The groups shown first. Absent: read from the server. */
    groups?: Group[] | null;
    /** Whether the caller is an admin. Absent: the signed-in account's. */
    isAdmin?: boolean;
  }

  let {
    client = new SharingClient(),
    groups = null,
    isAdmin = undefined,
  }: Props = $props();

  let admin = $derived(isAdmin ?? getAccount()?.isAdmin === true);

  // svelte-ignore state_referenced_locally
  let list = $state<Group[]>(groups ?? []);
  // svelte-ignore state_referenced_locally
  let loading = $state(groups === null);
  let busy = $state(false);
  let handle = $state("");
  let displayName = $state("");

  async function load(): Promise<void> {
    try {
      list = await client.groups();
    } catch (error) {
      toastState.show(
        `Could not list your groups: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (groups === null) void load();
  });

  async function create(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    busy = true;
    try {
      const group = await client.createGroup(handle.trim(), displayName.trim());
      await goto(resolve("/groups/[handle]", { handle: group.handle }));
    } catch (error) {
      toastState.show(
        `Could not create the group: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex-1 h-full w-full bg-base-100 overflow-y-auto">
  <div
    class="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6"
    data-testid="groups-page"
  >
    <h1 class="text-2xl font-semibold text-base-content">Groups</h1>
    <p class="text-base-content/60">
      A group owns projects together. Its owners manage it and own its projects;
      its members get the group's default role on them.
    </p>

    {#if loading}
      <p class="text-base-content/60">Loading…</p>
    {:else if list.length === 0}
      <p class="text-base-content/60" data-testid="no-groups">
        You are not in any group yet.
      </p>
    {:else}
      <ul class="space-y-2" data-testid="group-list">
        {#each list as group (group.handle)}
          <li class="card bg-base-200 flex-row items-center px-4 py-3 gap-4">
            <a
              class="flex-1 min-w-0"
              href={resolve("/groups/[handle]", { handle: group.handle })}
            >
              <span class="font-semibold">{group.displayName}</span>
              <span class="font-mono text-xs text-base-content/60 ml-2">
                @{group.handle}
              </span>
            </a>
            {#if group.yourRole === "owner"}
              <span class="badge badge-sm badge-outline">owner</span>
            {/if}
            <a
              class="btn btn-ghost btn-sm"
              href={resolve("/projects/[namespace]", {
                namespace: group.handle,
              })}
            >
              Projects
            </a>
          </li>
        {/each}
      </ul>
    {/if}

    {#if admin}
      <form
        class="card bg-base-200 p-4 flex flex-col sm:flex-row sm:items-end gap-3"
        onsubmit={create}
        data-testid="new-group-form"
      >
        <label class="form-control">
          <span class="label-text text-sm mb-1">Username</span>
          <input
            class="input input-sm w-full font-mono"
            bind:value={handle}
            placeholder="drone-team"
            required
            maxlength="39"
          />
        </label>
        <label class="form-control flex-1">
          <span class="label-text text-sm mb-1">Display name</span>
          <input
            class="input input-sm w-full"
            bind:value={displayName}
            placeholder="Drone team"
            maxlength="100"
          />
        </label>
        <button class="btn btn-primary btn-sm" type="submit" disabled={busy}>
          Create group
        </button>
      </form>
    {:else}
      <p
        class="text-sm text-base-content/60"
        data-testid="admins-create-groups"
      >
        Only admins create groups. Ask one to make a group and add you to it.
      </p>
    {/if}
  </div>
</div>
