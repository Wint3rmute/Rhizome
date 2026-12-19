<script lang="ts">
  import PageShell from "../PageShell.svelte";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { dialogState } from "../../DialogState.svelte";
  import { toastState } from "../../ToastState.svelte";
  import { getAccount, hasAccounts } from "../../account/accountState.svelte";
  import { getCurrentProject } from "../../ProjectState.svelte";
  import { projectPin } from "../../history/pin.svelte";
  import { builtin } from "../../iconHelper";
  import Icon from "../Icon.svelte";
  import {
    confirmDeleteProject,
    exportProject,
    promptRenameProject,
  } from "../projectActions";
  import {
    ROLES,
    SharingClient,
    VISIBILITIES,
    type Group,
    type Handle,
    type ProjectMember,
  } from "../../account/sharing";
  import { projectParams } from "../../vfs/projectId";
  import {
    canManage,
    type Project,
    type Role,
    type Visibility,
  } from "../../vfs/types";

  // `/projects/<namespace>/<slug>/settings` (database mode): who may see the
  // project, the people and groups it grants a role to, and moving it to
  // another namespace. Owners change all of it; everyone else sees why not.
  interface Props {
    projectId: string;
    /** Talks to the server; a fresh client by default. */
    client?: SharingClient;
    /** The project as the caller sees it. Absent: read from the server. */
    project?: Project | null;
    /** Its members. Absent: read from the server (owners only). */
    members?: ProjectMember[] | null;
    /** The caller's handle, a transfer target. Absent: the account's. */
    myHandle?: string | null;
    /** The caller's groups, the other transfer targets. Absent: read. */
    groups?: Group[] | null;
    /** Show the sharing sections. Absent: only where accounts exist. */
    sharing?: boolean;
  }

  let {
    projectId,
    client = new SharingClient(),
    project = null,
    members = null,
    myHandle = undefined,
    groups = null,
    sharing = undefined,
  }: Props = $props();

  // Sharing (visibility, members, moving) is database mode only; the general
  // actions below work for every project, folder mode included.
  let showSharing = $derived(sharing ?? hasAccounts());
  // Management acts on the stored project, even when its HCL fails to compile.
  let storedProject = $derived(getCurrentProject());
  let general = $derived(
    storedProject !== null && storedProject.id === projectId
      ? storedProject
      : null,
  );
  const downloadIcon = builtin("download");

  // svelte-ignore state_referenced_locally
  let current = $state<Project | null>(project);
  // svelte-ignore state_referenced_locally
  let list = $state<ProjectMember[]>(members ?? []);
  // svelte-ignore state_referenced_locally
  let myGroups = $state<Group[]>(groups ?? []);
  // svelte-ignore state_referenced_locally
  let loading = $state(project === null && (sharing ?? hasAccounts()));
  let busy = $state(false);

  let handle = $derived(
    myHandle === undefined ? (getAccount()?.handle ?? null) : myHandle,
  );
  let manages = $derived(current !== null && canManage(current));
  let namespace = $derived(projectParams(projectId).namespace);
  // Where the project may move: your own namespace and the groups you own.
  let targets = $derived(
    [
      ...(handle === null ? [] : [handle]),
      ...myGroups
        .filter((group) => group.yourRole === "owner")
        .map((group) => group.handle),
    ].filter((target) => target !== namespace),
  );

  // The member being added: a handle, picked from suggestions as you type.
  let newHandle = $state("");
  let newRole = $state<Role>("viewer");
  let suggestions = $state<Handle[]>([]);
  let moveTo = $state("");

  function failed(action: string, error: unknown): void {
    toastState.show(
      `Could not ${action}: ${error instanceof Error ? error.message : String(error)}`,
      "error",
    );
  }

  async function load(): Promise<void> {
    try {
      current = await client.project(projectId);
      if (canManage(current)) {
        list = await client.members(projectId);
        myGroups = await client.groups();
      }
    } catch (error) {
      failed("load the project", error);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (project === null && showSharing) void load();
  });

  async function run(action: string, step: () => Promise<void>) {
    busy = true;
    try {
      await step();
    } catch (error) {
      failed(action, error);
    } finally {
      busy = false;
    }
  }

  function setVisibility(visibility: Visibility): Promise<void> {
    return run("change who sees the project", async () => {
      current = await client.setVisibility(projectId, visibility);
    });
  }

  function setRole(member: ProjectMember, role: Role): Promise<void> {
    return run(`change ${member.displayName}'s role`, async () => {
      list = await client.setMember(projectId, member.handle, role);
    });
  }

  async function remove(member: ProjectMember): Promise<void> {
    const confirmed = await dialogState.confirm({
      title: "Remove member",
      message: `Take back what this project grants ${member.displayName} (@${member.handle})?`,
      confirmLabel: "Remove",
      danger: true,
    });
    if (!confirmed) return;
    await run(`remove ${member.displayName}`, async () => {
      await client.removeMember(projectId, member.handle);
      list = list.filter((each) => each.handle !== member.handle);
    });
  }

  async function add(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const target = newHandle.trim().replace(/^@/, "");
    if (target === "") return;
    await run(`add ${target}`, async () => {
      list = await client.setMember(projectId, target, newRole);
      newHandle = "";
      suggestions = [];
    });
  }

  let searchSeq = 0;
  async function suggest(): Promise<void> {
    const query = newHandle.trim().replace(/^@/, "");
    const seq = ++searchSeq;
    if (query === "") {
      suggestions = [];
      return;
    }
    const found = await client.searchHandles(query).catch(() => []);
    if (seq === searchSeq) suggestions = found;
  }

  async function transfer(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (moveTo === "" || current === null) return;
    const confirmed = await dialogState.confirm({
      title: "Move project",
      message: `Move "${current.name}" to ${moveTo}? Its old address keeps redirecting here until something else takes it.`,
      confirmLabel: "Move",
    });
    if (!confirmed) return;
    await run("move the project", async () => {
      const moved = await client.transfer(projectId, moveTo);
      toastState.show(`Moved to ${moved.id}.`, "success");
      await goto(
        resolve(
          "/projects/[namespace]/[project]/settings",
          projectParams(moved.id),
        ),
        { replaceState: true },
      );
    });
  }
</script>

<PageShell testid="project-settings-page">
  <div>
    <h1 class="text-2xl font-semibold text-base-content">Project settings</h1>
    <p class="text-sm text-base-content/60 mt-1 font-mono">{projectId}</p>
  </div>
  <section class="space-y-3" data-testid="general-settings">
    <h2 class="text-lg font-semibold">General</h2>
    <div class="flex flex-wrap gap-2">
      {#if general && canManage(general) && !projectPin.pin}
        <button
          class="btn btn-outline btn-sm"
          onclick={() => promptRenameProject(general)}
        >
          <Icon icon={builtin("pencil")} class="size-4" />
          Rename project
        </button>
      {/if}
      <button
        class="btn btn-outline btn-sm"
        title="Download all project files as a zip"
        onclick={() => exportProject(projectId)}
      >
        <Icon icon={downloadIcon} class="size-4" />
        Export project as zip
      </button>
      {#if general && canManage(general) && !projectPin.pin}
        <button
          class="btn btn-outline btn-error btn-sm"
          onclick={() => confirmDeleteProject(general)}
        >
          <Icon icon={builtin("trash")} class="size-4" />
          Delete project
        </button>
      {/if}
    </div>
  </section>
  {#if !showSharing}
    <!-- Folder mode: nobody to share with. -->
  {:else if loading}
    <p class="text-base-content/60">Loading…</p>
  {:else if current === null}
    <div role="alert" class="alert">This project could not be loaded.</div>
  {:else}
    {#if !manages}
      <div role="alert" class="alert" data-testid="not-an-owner">
        Only the project's owners can change who sees it.
      </div>
    {/if}

    <section class="space-y-3">
      <h2 class="text-lg font-semibold">Who can see it</h2>
      <div class="space-y-2" role="radiogroup" aria-label="Visibility">
        {#each VISIBILITIES as option (option.visibility)}
          <label class="flex items-start gap-3 cursor-pointer">
            <input
              type="radio"
              class="radio radio-sm mt-0.5"
              name="visibility"
              value={option.visibility}
              checked={current.visibility === option.visibility}
              disabled={!manages || busy}
              onchange={() => void setVisibility(option.visibility)}
            />
            <span>
              <span class="font-semibold">{option.label}</span>
              <span class="block text-sm text-base-content/60">
                {option.description}
              </span>
            </span>
          </label>
        {/each}
      </div>
    </section>

    {#if manages}
      <section class="space-y-3">
        <h2 class="text-lg font-semibold">Members</h2>
        {#if list.length === 0}
          <p class="text-base-content/60" data-testid="no-members">
            No explicit project grants. Namespace roles and instance admins
            still have access.
          </p>
        {:else}
          <ul class="space-y-2" data-testid="member-list">
            {#each list as member (member.handle)}
              <li
                class="card bg-base-200 flex-row items-center px-4 py-3 gap-4"
                data-testid="member-row"
              >
                <div class="flex-1 min-w-0 flex flex-wrap items-center gap-2">
                  <span class="font-semibold truncate">
                    {member.displayName}
                  </span>
                  <span class="font-mono text-xs text-base-content/60">
                    @{member.handle}
                  </span>
                  {#if member.kind === "group"}
                    <span class="badge badge-sm badge-ghost">group</span>
                  {/if}
                  {#if member.deactivated}
                    <span class="badge badge-sm badge-warning badge-outline">
                      deactivated
                    </span>
                  {/if}
                </div>
                <select
                  class="select select-sm w-auto"
                  aria-label={`Role of ${member.handle}`}
                  value={member.role}
                  disabled={busy}
                  onchange={(event) =>
                    void setRole(member, event.currentTarget.value as Role)}
                >
                  {#each ROLES as option (option.role)}
                    <option value={option.role}>{option.label}</option>
                  {/each}
                </select>
                <button
                  class="btn btn-ghost btn-sm text-error-ink"
                  disabled={busy}
                  onclick={() => void remove(member)}
                >
                  Remove
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        <form
          class="card bg-base-200 p-4 flex flex-col sm:flex-row sm:items-end gap-3"
          onsubmit={add}
          data-testid="add-member-form"
        >
          <label class="form-control flex-1">
            <span class="label-text text-sm mb-1">User or group</span>
            <input
              class="input input-sm w-full font-mono"
              bind:value={newHandle}
              oninput={() => void suggest()}
              list="member-suggestions"
              placeholder="username"
              autocomplete="off"
              required
            />
            <datalist id="member-suggestions">
              {#each suggestions as suggestion (suggestion.handle)}
                <option value={suggestion.handle}>
                  {suggestion.displayName}
                  {suggestion.kind === "group" ? "(group)" : ""}
                </option>
              {/each}
            </datalist>
          </label>
          <label class="form-control">
            <span class="label-text text-sm mb-1">Role</span>
            <select class="select select-sm" bind:value={newRole}>
              {#each ROLES as option (option.role)}
                <option value={option.role}>
                  {option.label}: {option.description}
                </option>
              {/each}
            </select>
          </label>
          <button class="btn btn-primary btn-sm" type="submit" disabled={busy}>
            Add
          </button>
        </form>
      </section>

      <section class="space-y-3">
        <h2 class="text-lg font-semibold">Move</h2>
        {#if targets.length === 0}
          <p class="text-base-content/60">
            You can move a project to your own namespace or to a group you own.
            You own no other.
          </p>
        {:else}
          <form
            class="flex flex-col sm:flex-row sm:items-end gap-3"
            onsubmit={transfer}
            data-testid="move-form"
          >
            <label class="form-control">
              <span class="label-text text-sm mb-1">Move to</span>
              <select
                class="select select-sm font-mono"
                bind:value={moveTo}
                required
              >
                <option value="" disabled>Pick a namespace</option>
                {#each targets as target (target)}
                  <option value={target}>{target}</option>
                {/each}
              </select>
            </label>
            <button
              class="btn btn-outline btn-sm"
              type="submit"
              disabled={busy || moveTo === ""}
            >
              Move project
            </button>
          </form>
        {/if}
      </section>
    {/if}
  {/if}
</PageShell>
