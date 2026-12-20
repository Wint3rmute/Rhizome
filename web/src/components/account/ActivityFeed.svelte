<script lang="ts">
  import PanelHeader from "../PanelHeader.svelte";
  import { ActivityClient, type ActivityEntry } from "../../account/activity";
  import {
    actorName,
    describeEvent,
    describeSession,
    sessionChangeCounts,
    sessionHighlights,
    sessionRevisions,
    when,
  } from "../../account/activityText";

  // A project's activity feed on its Overview (database mode): who changed
  // the project, newest first. Consecutive saves by one person under one
  // lock hold read as one editing session with the undo labels of what they
  // did; renames, moves, visibility and (for owners) membership changes sit
  // between them. "Show older" reads further back.
  interface Props {
    projectId: string;
    /** Talks to the server; a browser client by default. */
    client?: ActivityClient;
    /** Changes whenever the project may have changed: the feed reloads. */
    refreshKey?: unknown;
    /** Whether the viewer may delete entries: owners and instance admins. */
    canDelete?: boolean;
  }

  let {
    projectId,
    client = new ActivityClient(),
    refreshKey,
    canDelete = false,
  }: Props = $props();

  let entries = $state<ActivityEntry[]>([]);
  let next = $state<number | null>(null);
  let loading = $state(true);
  let failed = $state(false);
  let loadingOlder = $state(false);

  $effect(() => {
    const id = projectId;
    void refreshKey;
    let cancelled = false;
    client
      .projectActivity(id)
      .then((page) => {
        if (cancelled) return;
        entries = page.entries;
        next = page.next;
        failed = false;
      })
      .catch(() => {
        if (!cancelled) failed = true;
      })
      .finally(() => {
        if (!cancelled) loading = false;
      });
    return () => {
      cancelled = true;
    };
  });

  async function showOlder(): Promise<void> {
    if (next === null) return;
    loadingOlder = true;
    try {
      const page = await client.projectActivity(projectId, { before: next });
      entries = [...entries, ...page.entries];
      next = page.next;
    } catch {
      failed = true;
    } finally {
      loadingOlder = false;
    }
  }

  /** The entry whose delete button was pressed once, awaiting confirmation. */
  let confirming = $state<number | null>(null);
  let deleteFailure = $state<string | null>(null);

  async function remove(id: number): Promise<void> {
    if (confirming !== id) {
      confirming = id;
      return;
    }
    confirming = null;
    deleteFailure = null;
    try {
      await client.deleteEvent(projectId, id);
      entries = entries.filter((e) => e.type === "edits" || e.id !== id);
    } catch (error) {
      deleteFailure = error instanceof Error ? error.message : String(error);
    }
  }

  /** A stable key for an entry. */
  function keyOf(entry: ActivityEntry): string {
    return entry.type === "edits"
      ? `edits-${entry.lastEvent}`
      : `event-${entry.id}`;
  }
</script>

<section
  class="card flex flex-col overflow-hidden"
  aria-labelledby="overview-activity-title"
  data-testid="activity-feed"
>
  <PanelHeader title="Activity" id="overview-activity-title" />
  {#if loading}
    <p class="px-4 py-3 text-sm text-muted">Loading…</p>
  {:else if failed && entries.length === 0}
    <p class="px-4 py-3 text-sm text-muted">Could not load the activity.</p>
  {:else if entries.length === 0}
    <p class="px-4 py-3 text-sm text-muted">Nothing has happened yet.</p>
  {:else}
    {#if deleteFailure !== null}
      <p role="alert" class="px-4 py-2 text-sm text-error">{deleteFailure}</p>
    {/if}
    <ul class="divide-y divide-line" data-testid="activity-entries">
      {#each entries as entry (keyOf(entry))}
        <li class="px-4 py-3" data-testid="activity-entry">
          {#if entry.type === "edits"}
            <p class="text-sm text-base-content">
              <span class="font-semibold">
                {actorName(
                  entry.actor,
                  entry.via,
                  entry.agent ? entry.client : null,
                )}
              </span>
              {describeSession(entry)}
              {#if entry.agent}
                <span class="badge badge-sm badge-outline ms-1">agent</span>
              {/if}
            </p>
            {#if sessionChangeCounts(entry) !== ""}
              {@const listed = sessionHighlights(entry)}
              <ul
                class="mt-1 space-y-0.5 text-sm text-base-content/80"
                data-testid="activity-changes"
              >
                {#each listed.lines as line, index (index)}
                  <li class="font-mono text-xs break-all">{line}</li>
                {/each}
                {#if listed.more > 0}
                  <li class="text-xs text-muted">and {listed.more} more</li>
                {/if}
              </ul>
            {/if}
            {#if entry.labels.length > 0}
              <p
                class="mt-1 text-sm text-base-content/80"
                data-testid="activity-labels"
              >
                {entry.labels.join(" · ")}
              </p>
            {/if}
            <p class="mt-1 text-xs text-muted tabular-nums">
              {when(entry.from, entry.to)}
              {#if sessionRevisions(entry) !== ""}
                · {sessionRevisions(entry)}
              {/if}
            </p>
          {:else}
            <p class="text-sm text-base-content">
              <span class="font-semibold">
                {actorName(
                  entry.actor,
                  entry.via,
                  entry.agent ? entry.client : null,
                )}
              </span>
              {describeEvent(entry)}
            </p>
            <p
              class="mt-1 flex items-center gap-2 text-xs text-muted tabular-nums"
            >
              {when(entry.at)}
              {#if canDelete}
                <button
                  class="link link-hover"
                  data-testid="activity-delete"
                  onclick={() => void remove(entry.id)}
                >
                  {confirming === entry.id ? "Confirm delete" : "Delete"}
                </button>
              {/if}
            </p>
          {/if}
        </li>
      {/each}
    </ul>
    {#if next !== null}
      <div class="border-t border-line px-4 py-2">
        <button
          class="btn btn-ghost btn-sm"
          disabled={loadingOlder}
          onclick={showOlder}
        >
          Show older
        </button>
      </div>
    {/if}
  {/if}
</section>
