<script lang="ts">
  // Every thread of a project, by view (proposal 0007, task 0007.7). Threads
  // whose view was deleted stay reachable here; each row opens the thread on
  // its view in Modeling.
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import EmptyState from "../EmptyState.svelte";
  import { builtin } from "../../iconHelper";
  import { when } from "../../account/activityText";
  import { projectParams } from "../../vfs/projectId";
  import {
    liveComments,
    threadTitle,
    threadsByView,
    ThreadsClient,
  } from "../../threads/threads";
  import { ProjectThreads } from "../../threads/projectThreads.svelte";

  interface Props {
    projectId: string;
    /** Whether this instance keeps threads (database mode). */
    available: boolean;
    /** Talks to the server; a browser client by default. */
    client?: ThreadsClient;
  }

  let { projectId, available, client = new ThreadsClient() }: Props = $props();

  const threadsIcon = builtin("messages-square");
  // svelte-ignore state_referenced_locally
  const store = new ProjectThreads(client);
  let showResolved = $state(false);

  $effect(() => {
    if (available) void store.load(projectId);
  });

  let shown = $derived(
    showResolved
      ? store.threads
      : store.threads.filter((thread) => thread.resolvedAt === null),
  );
  let groups = $derived(threadsByView(shown));
  let resolvedCount = $derived(
    store.threads.filter((thread) => thread.resolvedAt !== null).length,
  );

  function threadHref(id: number): ResolvedPathname {
    const base = resolve("/projects/[namespace]/[project]/modeling/[...view]", {
      ...projectParams(projectId),
      view: "",
    });
    return `${base}?thread=${String(id)}` as ResolvedPathname;
  }
</script>

<div class="flex-1 min-h-0 w-full bg-base-100 overflow-y-auto">
  <div
    class="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-8"
    data-testid="threads-page"
  >
    <div class="flex items-end justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold text-base-content">Threads</h1>
        <p class="text-sm text-base-content/60 mt-1 font-mono">{projectId}</p>
      </div>
      {#if available && resolvedCount > 0}
        <label class="label cursor-pointer gap-2 text-sm">
          <input
            type="checkbox"
            class="toggle toggle-sm"
            bind:checked={showResolved}
          />
          Show {resolvedCount} resolved
        </label>
      {/if}
    </div>

    {#if !available}
      <EmptyState
        icon={threadsIcon}
        title="No threads here"
        description="Projects keep their discussions on a Rhizome server in database mode."
      />
    {:else if !store.loaded}
      <p class="text-base-content/60">Loading…</p>
    {:else if store.error !== null}
      <div role="alert" class="alert">The threads could not be loaded.</div>
    {:else if groups.length === 0}
      <EmptyState
        icon={threadsIcon}
        title={store.threads.length === 0
          ? "No threads yet"
          : "Every thread is resolved"}
        description="Turn on Threads in the Modeling toolbar to discuss a node, a connection or a spot on a view."
      />
    {:else}
      {#each groups as group (group.view)}
        <section class="space-y-2" data-testid="threads-view-group">
          <h2 class="text-lg font-semibold">{group.view}</h2>
          <ul class="divide-y divide-line border-y border-line">
            {#each group.threads as thread (thread.id)}
              {@const comments = liveComments(thread)}
              <li>
                <a
                  class="flex flex-col gap-0.5 py-3 hover:bg-base-200"
                  href={threadHref(thread.id)}
                  data-testid="project-thread-row"
                >
                  <span class="text-sm">{threadTitle(thread)}</span>
                  <span
                    class="flex flex-wrap items-center gap-1 text-xs text-base-content/60"
                  >
                    {thread.author?.displayName ?? "Someone"} · {when(
                      thread.createdAt,
                    )} · {comments.length}
                    {comments.length === 1 ? "comment" : "comments"}
                    {#if thread.resolvedAt !== null}
                      <span class="badge badge-xs badge-success badge-soft">
                        Resolved
                      </span>
                    {/if}
                    {#if thread.outdated}
                      <span class="badge badge-xs badge-warning badge-soft">
                        Outdated
                      </span>
                    {/if}
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        </section>
      {/each}
    {/if}
  </div>
</div>
