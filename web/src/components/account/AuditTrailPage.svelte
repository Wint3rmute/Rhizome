<script lang="ts">
  import PageTrail from "../PageTrail.svelte";
  import { resolve } from "$app/paths";
  import { getAccount } from "../../account/accountState.svelte";
  import type { Account } from "../../account/account";
  import { ActivityClient, type AuditEvent } from "../../account/activity";
  import { describeEvent, actorName, when } from "../../account/activityText";

  // `/admin/events`: everything that happened on the instance, newest first,
  // for admins. Saves, renames, moves, visibility and membership changes,
  // groups, sign-ins and failed sign-ins, access tokens and deactivations,
  // each with who acted, through what (web, MCP, command line) and where.
  // The filter keeps one kind of event; "Show older" reads further back.
  interface Props {
    /** Talks to the server; a browser client by default. */
    client?: ActivityClient;
    /** Who is looking. Absent: the signed-in account. */
    me?: Account | null;
  }

  let { client = new ActivityClient(), me = undefined }: Props = $props();

  let viewer = $derived(me === undefined ? getAccount() : me);

  /** The filter's choices: a label and the kind prefix it keeps. */
  const KINDS = [
    { label: "Everything", prefix: "" },
    { label: "Sign-ins", prefix: "auth." },
    { label: "Projects", prefix: "project." },
    { label: "Project members", prefix: "member." },
    { label: "Groups", prefix: "group." },
    { label: "Accounts", prefix: "user." },
    { label: "Access tokens", prefix: "token." },
  ];

  let kind = $state("");
  let events = $state<AuditEvent[]>([]);
  let next = $state<number | null>(null);
  let loading = $state(true);
  let failure = $state<string | null>(null);
  let loadingOlder = $state(false);

  /** Why a read failed, in words. */
  function reason(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  $effect(() => {
    if (viewer?.isAdmin !== true) return;
    const prefix = kind;
    let cancelled = false;
    loading = true;
    client
      .auditTrail({ kind: prefix })
      .then((page) => {
        if (cancelled) return;
        events = page.events;
        next = page.next;
        failure = null;
      })
      .catch((error: unknown) => {
        if (!cancelled) failure = reason(error);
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
      const page = await client.auditTrail({ kind, before: next });
      events = [...events, ...page.events];
      next = page.next;
    } catch (error) {
      failure = reason(error);
    } finally {
      loadingOlder = false;
    }
  }

  /** How the event's actor acted: web, MCP with its client and token, … */
  function through(event: AuditEvent): string {
    switch (event.via) {
      case "mcp": {
        const parts = [event.client, event.token && `token "${event.token}"`];
        const detail = parts.filter(Boolean).join(", ");
        return detail === "" ? "MCP" : `MCP (${detail})`;
      }
      case "cli":
        return "Command line";
      case "system":
        return "Rhizome";
      case "web":
        return "Web";
    }
  }
</script>

<div class="flex-1 h-full w-full bg-base-100 overflow-y-auto">
  <div
    class="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-6"
    data-testid="audit-trail-page"
  >
    <PageTrail
      href={resolve("/admin")}
      parent="Admin area"
      current="Audit trail"
    />
    <div class="flex flex-wrap items-end justify-between gap-4">
      <h1 class="text-2xl font-semibold text-base-content">Audit trail</h1>
      {#if viewer?.isAdmin === true}
        <label class="flex items-center gap-2 text-sm">
          Show
          <select
            class="select select-sm"
            bind:value={kind}
            data-testid="audit-trail-kind"
          >
            {#each KINDS as choice (choice.prefix)}
              <option value={choice.prefix}>{choice.label}</option>
            {/each}
          </select>
        </label>
      {/if}
    </div>
    {#if viewer?.isAdmin !== true}
      <div role="alert" class="alert">Only admins can see the audit trail.</div>
    {:else if loading}
      <p class="text-base-content/60">Loading…</p>
    {:else if failure !== null && events.length === 0}
      <div role="alert" class="alert alert-error">
        Could not read the audit trail: {failure}
      </div>
    {:else if events.length === 0}
      <p class="text-base-content/60">Nothing recorded yet.</p>
    {:else}
      <div class="overflow-x-auto border border-line">
        <table class="table table-sm" data-testid="audit-trail">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>What</th>
              <th>Where</th>
              <th>Through</th>
            </tr>
          </thead>
          <tbody>
            {#each events as event (event.id)}
              <tr data-testid="audit-event" data-kind={event.kind}>
                <td class="whitespace-nowrap tabular-nums text-base-content/70">
                  {when(event.at)}
                </td>
                <td class="whitespace-nowrap">
                  <span class="font-semibold">
                    {actorName(event.actor, event.via)}
                  </span>
                  {#if event.actor}
                    <span class="font-mono text-xs text-base-content/60">
                      @{event.actor.handle}
                    </span>
                  {/if}
                </td>
                <td>{describeEvent(event)}</td>
                <td class="font-mono text-xs">
                  {event.project ?? (event.group ? `@${event.group}` : "")}
                  {#if event.revision !== null}
                    <span class="text-base-content/60">
                      · r{event.revision}
                    </span>
                  {/if}
                </td>
                <td class="whitespace-nowrap text-base-content/70">
                  {through(event)}
                  {#if event.agent}
                    <span class="badge badge-sm badge-outline ms-1">agent</span>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if next !== null}
        <button
          class="btn btn-ghost btn-sm"
          disabled={loadingOlder}
          onclick={showOlder}
        >
          Show older
        </button>
      {/if}
    {/if}
  </div>
</div>
