<script lang="ts">
  import type { Account } from "../../account/account";

  // An account's name wherever it shows, with what kind of account it is:
  // `admin`, `guest`, and `deactivated` for an account that can no longer
  // sign in (its name stays everywhere it appeared, with this badge).
  interface Props {
    account: Pick<
      Account,
      "displayName" | "handle" | "isAdmin" | "isGuest" | "deactivated"
    >;
    /** Also show `@handle`. */
    showHandle?: boolean;
  }

  let { account, showHandle = false }: Props = $props();
</script>

<span
  class="inline-flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0"
  data-testid="account-name"
>
  <span class="font-semibold truncate">{account.displayName}</span>
  {#if showHandle}
    <span class="font-mono text-xs text-base-content/60">
      @{account.handle}
    </span>
  {/if}
  {#if account.isAdmin}
    <span class="badge badge-sm badge-primary badge-outline">admin</span>
  {/if}
  {#if account.isGuest}
    <span class="badge badge-sm badge-ghost">guest</span>
  {/if}
  {#if account.deactivated}
    <span
      class="badge badge-sm badge-warning"
      title="This account is deactivated: it can no longer sign in"
    >
      deactivated
    </span>
  {/if}
</span>
