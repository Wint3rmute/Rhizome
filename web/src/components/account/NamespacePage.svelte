<script lang="ts">
  import PageTrail from "../PageTrail.svelte";
  import { resolve } from "$app/paths";
  import EmptyState from "../EmptyState.svelte";
  import ProjectList from "../ProjectList.svelte";
  import { confirmDeleteProject, promptRenameProject } from "../projectActions";
  import { builtin } from "../../iconHelper";
  import { toastState } from "../../ToastState.svelte";
  import type { Account } from "../../account/account";
  import { getAccount } from "../../account/accountState.svelte";
  import { SharingClient, type Handle } from "../../account/sharing";
  import type { Project } from "../../vfs/types";

  // `/projects/<handle>` (database mode): a user's or a group's projects,
  // the ones the viewer can see. A group's page links to the group, where
  // its members are managed.
  interface Props {
    namespace: string;
    /** Who is looking. Absent: the signed-in account. */
    me?: Account | null;
    /** Talks to the server; a fresh client by default. */
    client?: SharingClient;
    /** What the handle names. Absent: read from the server. */
    owner?: Handle | null;
    /** The projects shown. Absent: read from the server. */
    projects?: Project[] | null;
  }

  let {
    namespace,
    me = undefined,
    client = new SharingClient(),
    owner = undefined,
    projects = null,
  }: Props = $props();

  let viewer = $derived(me === undefined ? getAccount() : me);
  // svelte-ignore state_referenced_locally
  let localOwner = $state<Handle | null>(owner ?? null);
  // svelte-ignore state_referenced_locally
  let localProjects = $state<Project[]>(projects ?? []);
  // svelte-ignore state_referenced_locally
  let loading = $state(owner === undefined);

  let canSeeAll = $derived(
    viewer?.isAdmin ||
      (localOwner?.kind === "user" && viewer?.handle === localOwner.handle),
  );

  async function load(): Promise<void> {
    try {
      localOwner = await client.handle(namespace);
      localProjects =
        localOwner === null ? [] : await client.projectsIn(namespace);
    } catch (error) {
      toastState.show(
        `Could not load ${namespace}: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (owner === undefined) {
      void namespace;
      loading = true;
      void load();
    }
  });

  async function rename(project: Project): Promise<void> {
    if (await promptRenameProject(project)) await load();
  }

  async function remove(project: Project): Promise<void> {
    if (await confirmDeleteProject(project)) await load();
  }
</script>

<div class="flex-1 h-full w-full bg-base-100 overflow-y-auto">
  <div
    class="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6"
    data-testid="namespace-page"
  >
    <PageTrail
      href={resolve("/projects")}
      parent="All projects"
      current={namespace}
    />
    {#if loading}
      <p class="text-base-content/60">Loading…</p>
    {:else if localOwner === null}
      <div class="flex justify-center py-12">
        <EmptyState
          icon={builtin("user-x")}
          title="Nobody here"
          description={`No user or group has the username "${namespace}".`}
        >
          {#snippet actions()}
            <a href={resolve("/projects")} class="btn btn-primary">
              All projects
            </a>
          {/snippet}
        </EmptyState>
      </div>
    {:else}
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 class="text-2xl font-semibold text-base-content">
          {localOwner.displayName}
        </h1>
        <span class="font-mono text-sm text-base-content/60">
          @{localOwner.handle}
        </span>
        <span class="badge badge-sm badge-ghost">
          {localOwner.kind === "group" ? "group" : "user"}
        </span>
        {#if localOwner.deactivated}
          <span class="badge badge-sm badge-warning badge-outline">
            deactivated
          </span>
        {/if}
        {#if localOwner.kind === "group"}
          <a
            class="btn btn-ghost btn-sm ml-auto"
            href={resolve("/groups/[handle]", { handle: localOwner.handle })}
          >
            Group members
          </a>
        {/if}
      </div>
      {#if localProjects.length === 0}
        <p class="text-base-content/60" data-testid="namespace-empty">
          {#if canSeeAll}
            No projects yet.
          {:else}
            No projects you can see.
          {/if}
        </p>
      {:else}
        <ProjectList
          projects={localProjects}
          showNamespace={false}
          onRename={rename}
          onDelete={remove}
        />
      {/if}
    {/if}
  </div>
</div>
