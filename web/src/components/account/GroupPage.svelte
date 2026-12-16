<script lang="ts">
  import PageTrail from "../PageTrail.svelte";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { dialogState } from "../../DialogState.svelte";
  import { toastState } from "../../ToastState.svelte";
  import AccountName from "./AccountName.svelte";
  import { getAccount } from "../../account/accountState.svelte";
  import {
    ROLES,
    SharingClient,
    type Group,
    type GroupMember,
    type GroupRole,
  } from "../../account/sharing";
  import type { Role } from "../../vfs/types";

  // `/groups/<handle>` (database mode): one group. Everyone sees its name;
  // its members also see who else is in it. Owners rename it, change its
  // handle and the default role its members get on its projects, and add,
  // promote or remove members. Any member may leave; the last owner stays.
  interface Props {
    handle: string;
    /** Talks to the server; a fresh client by default. */
    client?: SharingClient;
    /** The group shown first. Absent: read from the server. */
    group?: Group | null;
    /** The caller's handle. Absent: the signed-in account's. */
    myHandle?: string | null;
  }

  let {
    handle,
    client = new SharingClient(),
    group = null,
    myHandle = undefined,
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  let current = $state<Group | null>(group);
  // svelte-ignore state_referenced_locally
  let loading = $state(group === null);
  let missing = $state(false);
  let busy = $state(false);
  let newMember = $state("");
  let newMemberRole = $state<GroupRole>("member");

  let me = $derived(
    myHandle === undefined ? (getAccount()?.handle ?? null) : myHandle,
  );
  let owns = $derived(current?.yourRole === "owner");

  async function load(): Promise<void> {
    try {
      current = await client.group(handle);
    } catch (error) {
      missing = true;
      toastState.show(
        `Could not load the group: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (group === null) void load();
  });

  async function run(action: string, step: () => Promise<void>) {
    busy = true;
    try {
      await step();
    } catch (error) {
      toastState.show(
        `Could not ${action}: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    } finally {
      busy = false;
    }
  }

  function setMembers(members: GroupMember[]): void {
    if (current !== null) current = { ...current, members };
  }

  async function rename(): Promise<void> {
    if (current === null) return;
    const name = await dialogState.prompt({
      title: "Rename group",
      label: "Group name",
      initial: current.displayName,
      confirmLabel: "Rename",
    });
    if (!name || name === current.displayName) return;
    await run("rename the group", async () => {
      current = await client.updateGroup(handle, { displayName: name });
    });
  }

  async function changeHandle(): Promise<void> {
    const next = await dialogState.prompt({
      title: "Change username",
      label: "New username (old project addresses keep redirecting)",
      initial: handle,
      confirmLabel: "Change username",
    });
    if (!next || next === handle) return;
    await run("change the username", async () => {
      const changed = await client.updateGroup(handle, { handle: next });
      await goto(resolve("/groups/[handle]", { handle: changed.handle }), {
        replaceState: true,
      });
    });
  }

  function setDefaultRole(role: Role): Promise<void> {
    return run("change the default role", async () => {
      current = await client.updateGroup(handle, { defaultRole: role });
    });
  }

  function setRole(member: GroupMember, role: GroupRole): Promise<void> {
    return run(`change ${member.user.displayName}'s role`, async () => {
      setMembers(await client.setGroupMember(handle, member.user.handle, role));
    });
  }

  async function add(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const user = newMember.trim().replace(/^@/, "");
    if (user === "") return;
    await run(`add ${user}`, async () => {
      setMembers(await client.setGroupMember(handle, user, newMemberRole));
      newMember = "";
    });
  }

  async function remove(member: GroupMember): Promise<void> {
    const leaving = member.user.handle === me;
    const confirmed = await dialogState.confirm({
      title: leaving ? "Leave group" : "Remove member",
      message: leaving
        ? `Leave ${current?.displayName ?? handle}? You lose what the group gives you on its projects.`
        : `Remove ${member.user.displayName} (@${member.user.handle}) from the group?`,
      confirmLabel: leaving ? "Leave" : "Remove",
      danger: true,
    });
    if (!confirmed) return;
    await run(leaving ? "leave the group" : "remove the member", async () => {
      await client.removeGroupMember(handle, member.user.handle);
      if (leaving) {
        await goto(resolve("/groups"));
        return;
      }
      setMembers(
        (current?.members ?? []).filter(
          (each) => each.user.handle !== member.user.handle,
        ),
      );
    });
  }
</script>

<div class="flex-1 h-full w-full bg-base-100 overflow-y-auto">
  <div
    class="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-8"
    data-testid="group-page"
  >
    <PageTrail href={resolve("/groups")} parent="Groups" current={handle} />
    {#if loading}
      <p class="text-base-content/60">Loading…</p>
    {:else if current === null || missing}
      <div role="alert" class="alert">
        No group has the username "{handle}".
      </div>
    {:else}
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <h1 class="text-2xl font-semibold text-base-content">
          {current.displayName}
        </h1>
        <span class="font-mono text-sm text-base-content/60">
          @{current.handle}
        </span>
        <div class="ml-auto flex gap-2">
          <a
            class="btn btn-ghost btn-sm"
            href={resolve("/projects/[namespace]", {
              namespace: current.handle,
            })}
          >
            Projects
          </a>
          {#if owns}
            <button
              class="btn btn-ghost btn-sm"
              disabled={busy}
              onclick={rename}
            >
              Rename
            </button>
            <button
              class="btn btn-ghost btn-sm"
              disabled={busy}
              onclick={changeHandle}
            >
              Change username
            </button>
          {/if}
        </div>
      </div>

      <section class="space-y-3">
        <h2 class="text-lg font-semibold">Members' role on its projects</h2>
        <label class="flex items-center gap-3">
          <select
            class="select select-sm w-auto"
            aria-label="Default role"
            value={current.defaultRole}
            disabled={!owns || busy}
            onchange={(event) =>
              void setDefaultRole(event.currentTarget.value as Role)}
          >
            {#each ROLES.filter((option) => option.role !== "owner") as option (option.role)}
              <option value={option.role}>{option.label}</option>
            {/each}
          </select>
          <span class="text-sm text-base-content/60">
            Owners of the group always own its projects.
          </span>
        </label>
      </section>

      {#if current.members !== undefined}
        <section class="space-y-3">
          <h2 class="text-lg font-semibold">Members</h2>
          <ul class="space-y-2" data-testid="group-member-list">
            {#each current.members as member (member.user.handle)}
              <li
                class="card bg-base-200 flex-row items-center px-4 py-3 gap-4"
                data-testid="group-member-row"
              >
                <div class="flex-1 min-w-0">
                  <AccountName account={member.user} showHandle />
                </div>
                {#if owns}
                  <select
                    class="select select-sm w-auto"
                    aria-label={`Role of ${member.user.handle}`}
                    value={member.role}
                    disabled={busy}
                    onchange={(event) =>
                      void setRole(
                        member,
                        event.currentTarget.value as GroupRole,
                      )}
                  >
                    <option value="owner">Owner</option>
                    <option value="member">Member</option>
                  </select>
                {:else}
                  <span class="badge badge-sm badge-outline">
                    {member.role}
                  </span>
                {/if}
                {#if owns || member.user.handle === me}
                  <button
                    class="btn btn-ghost btn-sm text-error-ink"
                    disabled={busy}
                    onclick={() => void remove(member)}
                  >
                    {member.user.handle === me ? "Leave" : "Remove"}
                  </button>
                {/if}
              </li>
            {/each}
          </ul>
          {#if owns}
            <form
              class="card bg-base-200 p-4 flex flex-col sm:flex-row sm:items-end gap-3"
              onsubmit={add}
              data-testid="add-group-member-form"
            >
              <label class="form-control flex-1">
                <span class="label-text text-sm mb-1">Username</span>
                <input
                  class="input input-sm w-full font-mono"
                  bind:value={newMember}
                  placeholder="username"
                  autocomplete="off"
                  required
                />
              </label>
              <label class="form-control">
                <span class="label-text text-sm mb-1">Role</span>
                <select class="select select-sm" bind:value={newMemberRole}>
                  <option value="member">Member</option>
                  <option value="owner">Owner</option>
                </select>
              </label>
              <button
                class="btn btn-primary btn-sm"
                type="submit"
                disabled={busy}
              >
                Add
              </button>
            </form>
          {/if}
        </section>
      {/if}
    {/if}
  </div>
</div>
