<script lang="ts">
  import PageTrail from "../PageTrail.svelte";
  import { resolve } from "$app/paths";
  import { dialogState } from "../../DialogState.svelte";
  import { toastState } from "../../ToastState.svelte";
  import { copyToClipboard } from "../../clipboard";
  import {
    accountClient,
    getAccount,
    hasAccounts,
    noteChange,
  } from "../../account/accountState.svelte";
  import type {
    AccessToken,
    AccountClient,
    CreatedToken,
    TokenScope,
  } from "../../account/account";

  // `/settings/tokens`: personal access tokens for MCP clients and scripts
  // (database mode). A token's secret is shown once, right after it is
  // made; the list shows when each was last used and lets you revoke it.
  interface Props {
    /** Talks to the server; the shared client by default. */
    client?: AccountClient;
    /** The tokens shown first. Absent: read from the server. */
    tokens?: AccessToken[] | null;
    /** A token just made, whose secret is on show. Stories pass one. */
    created?: CreatedToken | null;
    /** Whether the instance has accounts. Absent: the instance decides. */
    accounts?: boolean;
  }

  let {
    client = accountClient(),
    tokens = null,
    created = null,
    accounts = hasAccounts(),
  }: Props = $props();

  // Seeded once from the props; the page owns them from then on.
  // svelte-ignore state_referenced_locally
  let list = $state<AccessToken[]>(tokens ?? []);
  // svelte-ignore state_referenced_locally
  let fresh = $state<CreatedToken | null>(created);
  // svelte-ignore state_referenced_locally
  let loading = $state(tokens === null && accounts);
  let name = $state("");
  let scope = $state<TokenScope>("write");
  let expiry = $state("90");
  let busy = $state(false);

  async function load(): Promise<void> {
    try {
      list = await client.tokens();
    } catch (error) {
      toastState.show(`Could not list your tokens: ${reason(error)}`, "error");
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (tokens === null && accounts) void load();
  });

  function reason(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  async function create(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    busy = true;
    try {
      fresh = await client.createToken(
        name,
        scope,
        expiry === "never" ? null : Number(expiry),
      );
      name = "";
      // Making a token may have made a guest account.
      noteChange();
      await load();
    } catch (error) {
      toastState.show(`Could not create the token: ${reason(error)}`, "error");
    } finally {
      busy = false;
    }
  }

  async function revoke(token: AccessToken): Promise<void> {
    const confirmed = await dialogState.confirm({
      title: "Revoke access token",
      message: `Revoke "${token.name}"? Anything using it stops working at once.`,
      confirmLabel: "Revoke",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await client.revokeToken(token.id);
      if (fresh?.accessToken.id === token.id) fresh = null;
      await load();
    } catch (error) {
      toastState.show(`Could not revoke the token: ${reason(error)}`, "error");
    }
  }

  async function copy(secret: string): Promise<void> {
    const copied = await copyToClipboard(secret);
    toastState.show(
      copied ? "Token copied." : "Could not copy: select it and copy it.",
      copied ? "success" : "warning",
    );
  }

  function when(stamp: string | null, never: string): string {
    return stamp === null ? never : new Date(stamp).toLocaleString();
  }
</script>

<div class="flex-1 h-full w-full bg-base-100 overflow-y-auto">
  <div
    class="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6"
    data-testid="access-tokens-page"
  >
    <PageTrail
      href={resolve("/settings")}
      parent="Application settings"
      current="Access tokens"
    />
    <div>
      <h1 class="text-2xl font-semibold text-base-content">Access tokens</h1>
      <p class="text-base-content/70 mt-2">
        Personal access tokens let MCP clients and scripts act for your account.
        Send one as <code class="font-mono">
          Authorization: Bearer rhz_pat_…
        </code>. A <strong>read</strong> token can only read; a
        <strong>write</strong> token can also edit, and its edits are credited to
        you, marked as an agent's.
      </p>
    </div>

    {#if !accounts}
      <div role="alert" class="alert">
        Access tokens need a Rhizome server that keeps accounts (database mode).
      </div>
    {:else}
      {#if fresh}
        <div
          role="alert"
          class="alert alert-success flex-col items-stretch gap-2"
          data-testid="new-token"
        >
          <p class="font-semibold">
            Token "{fresh.accessToken.name}" created. Copy it now: it won't be
            shown again.
          </p>
          <div class="join w-full">
            <input
              class="input input-sm join-item font-mono w-full"
              readonly
              value={fresh.token}
              aria-label="The new token"
              onfocus={(event) => event.currentTarget.select()}
            />
            <button
              type="button"
              class="btn btn-sm join-item"
              onclick={() => fresh && copy(fresh.token)}
            >
              Copy
            </button>
          </div>
        </div>
      {/if}

      <form
        class="card bg-base-200 p-4 flex flex-col sm:flex-row sm:items-end gap-3"
        onsubmit={create}
        data-testid="new-token-form"
      >
        <label class="form-control flex-1">
          <span class="label-text text-sm mb-1">Name</span>
          <input
            class="input input-sm w-full"
            bind:value={name}
            placeholder="Claude Code on my laptop"
            required
            maxlength="100"
          />
        </label>
        <label class="form-control">
          <span class="label-text text-sm mb-1">Scope</span>
          <select class="select select-sm" bind:value={scope}>
            <option value="write">Read and write</option>
            <option value="read">Read only</option>
          </select>
        </label>
        <label class="form-control">
          <span class="label-text text-sm mb-1">Expires</span>
          <select class="select select-sm" bind:value={expiry}>
            <option value="30">In 30 days</option>
            <option value="90">In 90 days</option>
            <option value="365">In a year</option>
            <option value="never">Never</option>
          </select>
        </label>
        <button class="btn btn-primary btn-sm" type="submit" disabled={busy}>
          Create token
        </button>
      </form>
      {#if getAccount() === null && tokens === null}
        <p class="text-sm text-base-content/60">
          You don't have an account yet: creating a token makes a guest account
          for you.
        </p>
      {/if}

      {#if loading}
        <p class="text-base-content/60">Loading…</p>
      {:else if list.length === 0}
        <p class="text-base-content/60" data-testid="no-tokens">
          No access tokens yet.
        </p>
      {:else}
        <ul class="space-y-2" data-testid="token-list">
          {#each list as token (token.id)}
            <li class="card bg-base-200 flex-row items-center px-4 py-3 gap-4">
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2">
                  <span class="font-semibold truncate">{token.name}</span>
                  <span class="badge badge-sm badge-outline">
                    {token.scope === "write" ? "read and write" : "read only"}
                  </span>
                </div>
                <div class="text-xs text-base-content/60 mt-1">
                  Created {when(token.createdAt, "")} · Last used {when(
                    token.lastUsedAt,
                    "never",
                  )} · Expires {when(token.expiresAt, "never")}
                </div>
              </div>
              <button
                class="btn btn-ghost btn-sm text-error-ink"
                onclick={() => revoke(token)}
              >
                Revoke
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>
</div>
