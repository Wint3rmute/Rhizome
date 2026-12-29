<!-- The bottom bar's network cell: what the REST calls are doing and, on a
     server backend, whether the live connection is up. Idle and connected it
     stays as quiet as "Project Saved"; a dropped connection shows at once.
     On a server backend the cell opens a details popover (a DaisyUI
     dropdown, like LockBadge's). Presentational: the bar passes the
     snapshots and the clock, stories pass fixed ones. -->
<script lang="ts">
  import NetActivityIndicator from "./NetActivityIndicator.svelte";
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";
  import {
    ACTIVITY_LABELS,
    isUploading,
    type NetActivitySnapshot,
  } from "../netActivity";
  import {
    liveLabel,
    relativeTime,
    type LiveStatusSnapshot,
  } from "../liveStatus";

  const spinnerIcon = builtin("loader-circle");
  const offlineIcon = builtin("wifi-off");
  const reconnectIcon = builtin("refresh-cw");
  const alertIcon = builtin("triangle-exclamation-point");

  // Everything the cell can say. All of it is laid out, unseen, under the
  // current state, so the cell is as wide as the widest and never resizes.
  const allLabels = [
    ...ACTIVITY_LABELS,
    "Connecting…",
    "Reconnecting…",
    "Disconnected",
    "Saving…",
    "Not saved",
    "Project Saved",
  ];

  let {
    activity,
    unsaved = false,
    live = null,
    now,
    onReconnect = () => undefined,
  }: {
    /** The REST requests, from the shared tracker. */
    activity: NetActivitySnapshot;
    /** Whether the open project's last edits were not saved. */
    unsaved?: boolean;
    /** The live connection, or null in browser-only mode (no popover). */
    live?: LiveStatusSnapshot | null;
    /** The current time (ms since the epoch), for "12 s ago". */
    now: number;
    /** Reconnects the live socket at once. */
    onReconnect?: () => void;
  } = $props();

  // A connection that is not up outranks the REST pill: it explains why
  // nothing new arrives.
  let down = $derived(live !== null && live.state !== "open");
  let busy = $derived(activity.visible && activity.label !== null);
  // A save shows its pill after a moment; until then nothing says it landed.
  let saving = $derived(isUploading(activity));
  let stateTone = $derived(
    live?.state === "off"
      ? "text-error-ink"
      : live?.state === "reconnecting"
        ? "text-warning-ink"
        : "text-muted",
  );
</script>

{#snippet cell()}
  <span class="inline-grid justify-items-end *:[grid-area:1/1]">
    <!-- The labels are drawn by CSS, so that they are not text in the page.
         `pl-5` is the room the icon and its gap take. -->
    {#each allLabels as label (label)}
      <span
        aria-hidden="true"
        class="invisible pl-5 text-xs after:content-[attr(data-label)]"
        data-label={label}
      ></span>
    {/each}
    {@render state()}
  </span>
{/snippet}

{#snippet state()}
  {#if down && live !== null}
    <span
      role="status"
      data-testid="net-activity"
      data-state={live.state}
      class="inline-flex items-center gap-1.5 text-xs {stateTone}"
    >
      {#if live.state === "off"}
        <Icon icon={offlineIcon} class="h-3.5 w-3.5" />
      {:else}
        <Icon
          icon={spinnerIcon}
          class="h-3.5 w-3.5 animate-[spin_0.8s_linear_infinite] motion-reduce:animate-none"
        />
      {/if}
      <span>{liveLabel(live)}</span>
    </span>
  {:else if busy && activity.label !== null}
    <NetActivityIndicator
      label={activity.label}
      error={activity.error}
      fading={activity.fading}
    />
  {:else if saving}
    <span
      role="status"
      data-testid="net-activity"
      data-state="saving"
      class="inline-flex items-center gap-1.5 text-xs text-muted"
    >
      Saving…
    </span>
  {:else if unsaved}
    <span
      role="status"
      data-testid="net-activity"
      data-state="unsaved"
      class="inline-flex items-center gap-1.5 text-xs text-error-ink"
    >
      <Icon icon={alertIcon} class="h-3.5 w-3.5" />
      <span>Not saved</span>
    </span>
  {:else}
    <!-- Idle: nothing in flight, so the last write is safely persisted. -->
    <span
      role="status"
      data-testid="net-activity"
      data-state="saved"
      class="inline-flex items-center gap-1.5 text-xs text-muted"
    >
      <span aria-hidden="true" class="text-success-ink">✓</span>
      <span>Project Saved</span>
    </span>
  {/if}
{/snippet}

{#if live === null}
  <!-- Browser-only mode: no connection to report, display-only. -->
  <span class="hidden sm:inline-flex shrink-0 pointer-events-none">
    {@render cell()}
  </span>
{:else}
  <div
    class="dropdown dropdown-top dropdown-end hidden sm:inline-flex shrink-0"
    data-testid="net-status"
  >
    <div
      tabindex="0"
      role="button"
      class="btn btn-ghost btn-xs font-normal px-1"
      title="Connection details"
      aria-label="Connection: {liveLabel(live)}"
    >
      {@render cell()}
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      tabindex="0"
      data-testid="net-status-details"
      class="dropdown-content z-50 card shadow-(--shadow-overlay) p-4 w-80 max-w-[90vw] text-left text-sm font-normal"
    >
      <p class="font-semibold">Live updates: {liveLabel(live)}</p>
      <p class="text-muted mt-1">
        {#if live.state === "open"}
          Other people's changes show up as they happen.
        {:else if live.state === "reconnecting"}
          Changes made elsewhere show up once the connection is back.
        {:else if live.state === "connecting"}
          Opening the connection to the server.
        {:else}
          Not connected. Changes made elsewhere will not show up.
        {/if}
      </p>
      <dl
        class="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs"
        data-testid="net-status-facts"
      >
        {#if live.since !== null}
          <dt class="text-muted">Since</dt>
          <dd>{relativeTime(live.since, now)}</dd>
        {/if}
        <dt class="text-muted">Following</dt>
        <dd
          class={[
            "[overflow-wrap:anywhere]",
            live.projects.length > 0 && "font-mono",
          ]}
        >
          {live.projects.length > 0 ? live.projects.join(", ") : "nothing"}
        </dd>
        <dt class="text-muted">Last update</dt>
        <dd>
          {live.lastNoticeAt !== null
            ? relativeTime(live.lastNoticeAt, now)
            : "none yet"}
        </dd>
        {#if live.state === "reconnecting"}
          <dt class="text-muted">Attempt</dt>
          <dd data-testid="net-status-attempt">
            {live.attempt}{live.nextRetryAt !== null
              ? `, next ${relativeTime(Math.max(live.nextRetryAt, now), now)}`
              : ""}
          </dd>
        {/if}
      </dl>
      {#if live.state !== "open"}
        <button
          type="button"
          class="btn btn-sm btn-primary mt-3 w-full"
          onclick={onReconnect}
        >
          <Icon icon={reconnectIcon} class="h-4 w-4" />
          Reconnect now
        </button>
      {/if}
      <div class="mt-3 pt-3 border-t border-line">
        {#if unsaved}
          <p
            class="mb-2 text-xs text-error-ink"
            data-testid="net-status-unsaved"
          >
            The server did not save your last edits.
          </p>
        {/if}
        <p class="font-semibold">Requests</p>
        {#if activity.requests.length === 0}
          <p class="text-muted mt-1 text-xs">None in flight.</p>
        {:else}
          <ul class="mt-1 text-xs" data-testid="net-status-requests">
            {#each activity.requests as request, i (i)}
              <li class="flex justify-between gap-3">
                <span>{request.label}</span>
                <span class="text-muted">
                  {relativeTime(request.since, now)}
                </span>
              </li>
            {/each}
          </ul>
        {/if}
        {#if activity.lastFailure !== null}
          <p class="mt-2 text-xs" data-testid="net-status-failure">
            <span class="text-error-ink">Last failed:</span>
            {activity.lastFailure.label.replace(/…$/, "")}
            ({activity.lastFailure.status ?? "no answer"}), {relativeTime(
              activity.lastFailure.at,
              now,
            )}
          </p>
        {/if}
      </div>
    </div>
  </div>
{/if}
