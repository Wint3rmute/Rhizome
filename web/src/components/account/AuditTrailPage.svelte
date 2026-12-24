<script lang="ts">
  import SectionPage from "../SectionPage.svelte";
  import { getAccount } from "../../account/accountState.svelte";
  import type { Account } from "../../account/account";
  import { ActivityClient, type AuditEvent } from "../../account/activity";
  import {
    actorName,
    describeEvent,
    eventExcerpt,
    eventIcon,
    eventRevision,
    when,
  } from "../../account/activityText";
  import CommentExcerpt from "../CommentExcerpt.svelte";
  import AccordionItem from "../AccordionItem.svelte";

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

  /** The accordion's name: opening one event closes the others. */
  const accordion = $props.id();

  /** The project or group an event happened to, or "". */
  function where(event: AuditEvent): string {
    return event.project ?? (event.group ? `@${event.group}` : "");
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

<SectionPage
  section="Administration"
  title="Audit trail"
  testid="audit-trail-page"
>
  {#snippet actions()}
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
  {/snippet}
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
    <ul
      class="divide-y divide-line border border-line"
      data-testid="audit-trail"
    >
      {#each events as event (event.id)}
        {const place = $derived(where(event))}
        {const revision = $derived(eventRevision(event))}
        <AccordionItem
          icon={eventIcon(event.kind)}
          {accordion}
          testid="audit-event"
          data-kind={event.kind}
        >
          {#snippet summary()}
            <span class="block text-sm text-base-content">
              <span class="font-semibold">
                {actorName(event.actor, event.via)}
              </span>
              {describeEvent(event)}
              {#if event.agent}
                <span class="badge badge-sm badge-outline ms-1">agent</span>
              {/if}
            </span>
            {#if eventExcerpt(event) !== ""}
              <CommentExcerpt
                markdown={eventExcerpt(event)}
                class="mt-1 text-sm text-base-content/80"
              />
            {/if}
            <span class="mt-1 block text-xs text-muted tabular-nums">
              {when(event.at)}
              {#if place !== ""}
                · <span class="font-mono break-all">{place}</span>
              {/if}
            </span>
          {/snippet}
          {#snippet details()}
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
              {#if event.actor}
                <dt class="text-muted">Account</dt>
                <dd class="font-mono break-all">@{event.actor.handle}</dd>
              {/if}
              <dt class="text-muted">Through</dt>
              <dd>{through(event)}</dd>
              {#if revision !== null}
                <dt class="text-muted">Revision</dt>
                <dd class="tabular-nums">{revision}</dd>
              {/if}
            </dl>
          {/snippet}
        </AccordionItem>
      {/each}
    </ul>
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
</SectionPage>
