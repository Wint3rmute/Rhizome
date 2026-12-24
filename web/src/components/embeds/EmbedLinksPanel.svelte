<script lang="ts">
  import StatusBadge from "../StatusBadge.svelte";
  import { dialogState } from "../../DialogState.svelte";
  import { toastState } from "../../ToastState.svelte";
  import { copyToClipboard } from "../../clipboard";
  import { HistoryClient, type Baseline } from "../../history/history";
  import {
    EmbedLinksClient,
    iframeSnippet,
    isExpired,
    shareUrl,
    type CreatedEmbedLink,
    type EmbedLink,
  } from "../../embeds/embeds";

  // The embed links of one view (database mode, proposal 0007): anyone with
  // one sees this view, also of a private project, for example in an iframe
  // on a Confluence page. An Editor makes a link showing the latest state or
  // a baseline, optionally expiring; its token is shown once, as the link and
  // as an <iframe> snippet. The list shows when each link was last used and
  // revokes it.
  interface Props {
    /** The project's id (`namespace/slug`). */
    projectId: string;
    /** The view's label. */
    view: string;
    /** The embed page's absolute URL, without a token. */
    embedUrl: string;
    /** Whether the instance allows embed links (an admin's switch). */
    enabled?: boolean;
    /** Talks to the server. */
    client?: EmbedLinksClient;
    /** Reads the project's baselines. */
    historyClient?: HistoryClient;
    /** The links shown first. Absent: read from the server. */
    links?: EmbedLink[] | null;
    /** The baselines offered. Absent: read from the server. */
    baselines?: Baseline[] | null;
    /** A link just made, whose token is on show. Stories pass one. */
    created?: CreatedEmbedLink | null;
  }

  let {
    projectId,
    view,
    embedUrl,
    enabled = true,
    client = new EmbedLinksClient(),
    historyClient = new HistoryClient(),
    links = null,
    baselines = null,
    created = null,
  }: Props = $props();

  // Seeded once from the props; the panel owns them from then on.
  // svelte-ignore state_referenced_locally
  let list = $state<EmbedLink[]>(links ?? []);
  // svelte-ignore state_referenced_locally
  let pins = $state<Baseline[]>(baselines ?? []);
  // svelte-ignore state_referenced_locally
  let fresh = $state<CreatedEmbedLink | null>(created);
  // svelte-ignore state_referenced_locally
  let loading = $state(links === null);
  let pin = $state("");
  let expiry = $state("never");
  let busy = $state(false);

  // Only this view's links: the server lists the project's.
  let shown = $derived(list.filter((link) => link.view === view));
  let freshUrl = $derived(fresh ? shareUrl(embedUrl, fresh.token) : "");

  function reason(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  async function load(): Promise<void> {
    try {
      list = await client.links(projectId);
    } catch (error) {
      toastState.show(`Could not list embed links: ${reason(error)}`, "error");
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (links === null) void load();
    if (baselines === null) {
      historyClient
        .baselines(projectId)
        .then((found) => (pins = found))
        .catch(() => (pins = []));
    }
  });

  async function create(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    busy = true;
    try {
      fresh = await client.create(projectId, {
        view,
        ...(pin !== "" && { baseline: pin }),
        ...(expiry !== "never" && { expiresInDays: Number(expiry) }),
      });
      await load();
    } catch (error) {
      toastState.show(
        `Could not create the embed link: ${reason(error)}`,
        "error",
      );
    } finally {
      busy = false;
    }
  }

  async function revoke(link: EmbedLink): Promise<void> {
    const confirmed = await dialogState.confirm({
      title: "Revoke embed link",
      message:
        "Revoke this embed link? Every page that embeds it stops showing the view at once.",
      confirmLabel: "Revoke",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await client.revoke(projectId, link.id);
      if (fresh?.link.id === link.id) fresh = null;
      await load();
    } catch (error) {
      toastState.show(
        `Could not revoke the embed link: ${reason(error)}`,
        "error",
      );
    }
  }

  async function copy(text: string, what: string): Promise<void> {
    const copied = await copyToClipboard(text);
    toastState.show(
      copied ? `${what} copied.` : "Could not copy: select it and copy it.",
      copied ? "success" : "warning",
    );
  }

  function when(stamp: string | null, never: string): string {
    return stamp === null ? never : new Date(stamp).toLocaleDateString();
  }

  /** What a link shows, in words. */
  function shows(link: EmbedLink): string {
    if (link.baseline === null) return "Latest";
    const found = pins.find((baseline) => baseline.slug === link.baseline);
    return `Baseline ${found?.name ?? link.baseline}`;
  }
</script>

<div class="flex flex-col gap-3" data-testid="embed-links">
  <div>
    <h4 class="font-semibold text-sm">Embed links</h4>
    <p class="text-xs text-muted mt-1">
      Anyone with an embed link sees this view, even when the project is
      private, and nothing else of it. Revoke a link to stop it.
    </p>
  </div>

  {#if !enabled}
    <div role="alert" class="alert text-xs">
      An admin turned embed links off for this instance.
    </div>
  {:else}
    {#if fresh}
      <div
        role="alert"
        class="alert alert-success flex-col items-stretch gap-2 text-xs"
        data-testid="new-embed-link"
      >
        <p class="font-semibold">
          Embed link created. Copy it now: it won't be shown again.
        </p>
        <div class="join w-full">
          <input
            class="input input-sm join-item font-mono text-xs w-full"
            readonly
            value={freshUrl}
            aria-label="The new embed link"
            onfocus={(event) => event.currentTarget.select()}
          />
          <button
            type="button"
            class="btn btn-sm join-item"
            onclick={() => copy(freshUrl, "Link")}
          >
            Copy link
          </button>
        </div>
        <button
          type="button"
          class="btn btn-sm self-end"
          onclick={() => copy(iframeSnippet(freshUrl), "Embed code")}
        >
          Copy &lt;iframe&gt; code
        </button>
      </div>
    {/if}

    <form
      class="flex flex-wrap items-end gap-2"
      onsubmit={create}
      data-testid="new-embed-link-form"
    >
      <label class="form-control flex-1 min-w-32">
        <span class="label-text text-xs mb-1">Shows</span>
        <select class="select select-sm w-full" bind:value={pin}>
          <option value="">The latest state</option>
          {#each pins as baseline (baseline.slug)}
            <option value={baseline.slug}>Baseline {baseline.name}</option>
          {/each}
        </select>
      </label>
      <label class="form-control">
        <span class="label-text text-xs mb-1">Expires</span>
        <select class="select select-sm" bind:value={expiry}>
          <option value="never">Never</option>
          <option value="7">In 7 days</option>
          <option value="30">In 30 days</option>
          <option value="90">In 90 days</option>
          <option value="365">In a year</option>
        </select>
      </label>
      <button class="btn btn-primary btn-sm" type="submit" disabled={busy}>
        Create embed link
      </button>
    </form>
  {/if}

  {#if loading}
    <p class="text-xs text-muted">Loading…</p>
  {:else if shown.length > 0}
    <ul class="flex flex-col gap-1.5" data-testid="embed-link-list">
      {#each shown as link (link.id)}
        <li class="flex items-center gap-3 rounded-box bg-base-200 px-3 py-2">
          <div class="flex-1 min-w-0 text-xs">
            <div class="flex items-center gap-2">
              <span class="font-semibold">{shows(link)}</span>
              {#if isExpired(link)}
                <StatusBadge status="warning">Expired</StatusBadge>
              {/if}
            </div>
            <div class="text-muted mt-0.5">
              By {link.creator?.displayName ?? "someone"} on {when(
                link.createdAt,
                "",
              )} · Last used {when(link.lastUsedAt, "never")} · Expires {when(
                link.expiresAt,
                "never",
              )}
            </div>
          </div>
          <button
            type="button"
            class="btn btn-ghost btn-xs text-error-ink"
            onclick={() => revoke(link)}
          >
            Revoke
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>
