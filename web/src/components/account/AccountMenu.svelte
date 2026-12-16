<script lang="ts">
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import Icon from "../Icon.svelte";
  import AccountName from "./AccountName.svelte";
  import { builtin, ICON_STROKE_EMPHASIS } from "../../iconHelper";
  import { toastState } from "../../ToastState.svelte";
  import {
    getAccount,
    refreshAccount,
    signOut,
  } from "../../account/accountState.svelte";
  import type { Account } from "../../account/account";

  // The navbar's account menu (database mode): who you are, your access
  // tokens, the users page for admins, and signing out. A visitor without an
  // account is told that their first change makes a guest account. Opening
  // the menu reads the account again, since any change may have made one.
  interface Props {
    /**
     * The account shown. Absent means "uncontrolled": the shared account
     * state. Stories pass one (or null for a visitor).
     */
    account?: Account | null | undefined;
  }

  let { account = undefined }: Props = $props();

  let shown = $derived(account === undefined ? getAccount() : account);

  const userIcon = builtin("circle-user");
  const tokenIcon = builtin("key-round");
  const usersIcon = builtin("users");
  const trailIcon = builtin("scroll-text");
  const settingsIcon = builtin("sliders-horizontal");
  const signOutIcon = builtin("log-out");
  const projectsIcon = builtin("folder-open");
  const groupsIcon = builtin("users-round");

  // A run of menu rows inside the panel: a hairline above, and no surface,
  // border or shadow of its own (the panel is the menu's surface).
  const group =
    "menu w-full p-1 border-t border-line bg-transparent shadow-none";

  async function handleSignOut(): Promise<void> {
    try {
      await signOut();
      toastState.show("Signed out.", "success");
      await goto(resolve("/projects"));
    } catch (error) {
      toastState.show(
        `Could not sign out: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    }
  }
</script>

<div
  class="dropdown dropdown-end dropdown-bottom flex items-stretch"
  data-testid="account-menu"
>
  <div
    tabindex="0"
    role="button"
    class="nav-cell-btn px-3 gap-2"
    title={shown ? `Signed in as ${shown.displayName}` : "Not signed in"}
    aria-label={shown ? `Account: ${shown.displayName}` : "Account"}
    onfocus={() => {
      if (account === undefined) void refreshAccount();
    }}
  >
    <Icon icon={userIcon} class="w-4 h-4" strokeWidth={ICON_STROKE_EMPHASIS} />
    {#if shown}
      <span class="hidden lg:inline max-w-40 truncate">
        {shown.displayName}
      </span>
    {/if}
  </div>
  <!-- One floating menu surface (DESIGN: menus): who you are on top, then
       the links, then Sign out, each group split by a hairline. The lists
       inside draw no surface of their own, so nothing boxes inside a box. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    tabindex="0"
    class="dropdown-content z-50 w-72 max-w-[90vw] bg-base-100 text-base-content border border-line-strong shadow-(--shadow-overlay) text-left text-sm font-normal"
    data-testid="account-menu-content"
  >
    <div class="px-3 py-3">
      {#if shown}
        <AccountName account={shown} showHandle />
        {#if shown.isGuest}
          <p class="text-base-content/60 mt-2">
            A guest account, made with your first change. Your work is credited
            to it, and this browser stays signed in to it.
          </p>
        {/if}
      {:else}
        <p class="font-semibold">Not signed in</p>
        <p class="text-base-content/60 mt-2">
          Your first change makes a guest account, so your work is credited to
          you.
        </p>
      {/if}
    </div>
    <ul class={group}>
      {#if shown}
        <li>
          <a
            href={resolve("/projects/[namespace]", {
              namespace: shown.handle,
            })}
          >
            <Icon icon={projectsIcon} class="w-4 h-4" />
            Your projects
          </a>
        </li>
        <li>
          <a href={resolve("/groups")}>
            <Icon icon={groupsIcon} class="w-4 h-4" />
            Groups
          </a>
        </li>
      {/if}
      <li>
        <a href={resolve("/settings")}>
          <Icon icon={builtin("sliders-vertical")} class="w-4 h-4" />
          Application Settings
        </a>
      </li>
      <li>
        <a href={resolve("/settings/tokens")}>
          <Icon icon={tokenIcon} class="w-4 h-4" />
          Access tokens
        </a>
      </li>
      {#if shown?.isAdmin}
        <li>
          <a href={resolve("/admin/users")}>
            <Icon icon={usersIcon} class="w-4 h-4" />
            Users
          </a>
        </li>
        <li>
          <a href={resolve("/admin/events")}>
            <Icon icon={trailIcon} class="w-4 h-4" />
            Audit trail
          </a>
        </li>
        <li>
          <a href={resolve("/admin/settings")}>
            <Icon icon={settingsIcon} class="w-4 h-4" />
            Instance settings
          </a>
        </li>
      {/if}
    </ul>
    {#if shown && !shown.isGuest}
      <ul class={group}>
        <li>
          <button type="button" onclick={handleSignOut}>
            <Icon icon={signOutIcon} class="w-4 h-4" />
            Sign out
          </button>
        </li>
      </ul>
    {/if}
  </div>
</div>
