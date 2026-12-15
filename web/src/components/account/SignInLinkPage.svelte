<script lang="ts">
  import { resolve } from "$app/paths";
  import AccountName from "./AccountName.svelte";
  import { accountClient, setAccount } from "../../account/accountState.svelte";
  import type { Account, AccountClient } from "../../account/account";

  // `/sign-in#<token>`: signs this browser in with a one-time link from
  // `rhizome users add` or `rhizome users sign-in-link`. The link is used
  // only when you press the button, so a link preview cannot use it up.
  interface Props {
    /** The token from the link's fragment, or "" when there is none. */
    token: string;
    /** Talks to the server; the shared client by default. */
    client?: AccountClient;
  }

  let { token, client = accountClient() }: Props = $props();

  let busy = $state(false);
  let failure = $state<string | null>(null);
  let signedIn = $state<Account | null>(null);
  let peeked = $state<Account | null>(null);
  let peeking = $state(false);
  let peekedToken = $state<string | null>(null);

  $effect(() => {
    if (token === "" || token === peekedToken) return;
    peekedToken = token;
    void peek();
  });

  async function peek(): Promise<void> {
    peeking = true;
    failure = null;
    try {
      peeked = await client.peekSignInLink(token);
    } catch (error) {
      peeked = null;
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      peeking = false;
    }
  }

  async function signIn(): Promise<void> {
    if (busy) return;
    busy = true;
    failure = null;
    try {
      signedIn = await client.useSignInLink(token);
      setAccount(signedIn);
    } catch (error) {
      // The link stopped working between the peek and the button press: stop
      // claiming it signs in as the account it named.
      peeked = null;
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex-1 h-full w-full bg-base-100 overflow-y-auto">
  <div class="max-w-md mx-auto px-4 py-12" data-testid="sign-in-page">
    <div class="card bg-base-200 shadow-(--shadow-overlay)">
      <div class="card-body gap-4">
        <h1 class="card-title text-2xl">
          {#if !signedIn && peeked}
            Sign in as {peeked.displayName}
          {:else}
            Sign in
          {/if}
        </h1>
        {#if signedIn}
          <p>Signed in as <AccountName account={signedIn} showHandle /></p>
          <a class="btn btn-primary" href={resolve("/projects")}>
            Go to the projects
          </a>
        {:else if token === ""}
          <p class="text-base-content/70">
            This page needs a one-time sign-in link. Ask an admin for one: they
            make it with <code class="font-mono">
              rhizome users sign-in-link
            </code>.
          </p>
        {:else}
          {#if peeked}
            <p class="text-base-content/70">
              This one-time link signs this browser in as
              <AccountName account={peeked} showHandle />. It works once, within
              24 hours of being made.
            </p>
          {:else if peeking}
            <p class="text-base-content/70">Checking this one-time link…</p>
          {:else}
            <p class="text-base-content/70">
              This one-time link signs this browser in. It works once, within 24
              hours of being made.
            </p>
          {/if}
          {#if failure}
            <div role="alert" class="alert alert-error text-sm">{failure}</div>
          {/if}
          <button
            class="btn btn-primary"
            onclick={signIn}
            disabled={busy || peeking}
          >
            Sign in
          </button>
        {/if}
      </div>
    </div>
  </div>
</div>
