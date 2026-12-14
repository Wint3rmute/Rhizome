<!-- The project lock affordance, docked in the bottom bar next to the saved
     indicator: a lucide lock that spins (DaisyUI swap-rotate, like the
     modeling toolbar's Grid switch) between open and closed. The whole thing
     is one dropdown trigger opening the holder menu (who holds it, your
     name, the rename row, and — while you hold it — an unlock button). Reads
     the holder as a prop so stories stay deterministic; the app passes the
     shared lock state. -->
<script lang="ts">
  import { dialogState } from "../DialogState.svelte";
  import { projectLock } from "../collab/projectLock.svelte";
  import { setUsername } from "../collab/identity";
  import {
    getAccount,
    hasAccounts,
    renameAccount,
  } from "../account/accountState.svelte";
  import { toastState } from "../ToastState.svelte";
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  const lockedIcon = builtin("lock");
  const unlockedIcon = builtin("lock-open");
  const viewOnlyIcon = builtin("eye");

  let {
    holder,
    me: meProp = undefined,
    mine: heldHere = undefined,
    direction = "top",
    viewOnly: viewOnlyProp = undefined,
  }: {
    /** Who holds the project, or null when it is free (no icon then). */
    holder: string | null;
    /**
     * Our own display name, for the "You are" row and the rename prompt.
     * Absent: the account's name in database mode, else the browser's.
     */
    me?: string | null;
    /**
     * Whether this tab is the holder. The server decides (by session and
     * tab, not by name), so it defaults to the shared lock state.
     */
    mine?: boolean | undefined;
    /** Which way the details pop over opens. */
    direction?: "top" | "bottom";
    /**
     * Whether the caller may only view the project (a Viewer). Defaults to
     * the role the server reports in the shared lock state.
     */
    viewOnly?: boolean | undefined;
  } = $props();

  const readOnlyRole = $derived(viewOnlyProp ?? projectLock.role === "viewer");

  const mine = $derived(
    holder !== null && (heldHere ?? projectLock.lockedByYou),
  );
  const me = $derived(
    meProp !== undefined
      ? meProp
      : (getAccount()?.displayName ?? projectLock.me),
  );

  let unlocking = $state(false);

  async function handleUnlock(): Promise<void> {
    if (unlocking || !projectLock.holding) return;
    unlocking = true;
    try {
      await projectLock.unlock();
      toastState.show("Project unlocked.", "success");
    } finally {
      unlocking = false;
    }
  }

  async function handleRename(): Promise<void> {
    const next = await dialogState.prompt({
      title: "Display name",
      label: "Your display name",
      initial: me ?? "",
      confirmLabel: "Save",
    });
    if (next === null) return;
    const stored = setUsername(next);
    if (stored === null) {
      toastState.show("Display name can't be blank.", "warning");
      return;
    }
    if (hasAccounts()) {
      // Database mode: the name belongs to the account, so everyone sees
      // the new one (and a visitor gets their guest account now).
      try {
        projectLock.me = (await renameAccount(stored)).displayName;
      } catch (error) {
        toastState.show(
          `Could not rename you: ${error instanceof Error ? error.message : String(error)}`,
          "error",
        );
      }
      void projectLock.refresh();
      return;
    }
    projectLock.me = stored;
    // A lock belongs to this tab, not to a name, so a held one stays held.
    // The next request carries the new name; re-read so it shows at once.
    void projectLock.refresh();
  }
</script>

<div
  class="dropdown dropdown-end {direction === 'top' ? 'dropdown-top' : ''}"
  data-testid="lock-badge"
>
  <div
    tabindex="0"
    role="button"
    class="btn btn-xs btn-square {holder !== null
      ? 'btn-primary'
      : 'btn-ghost'}"
    title={holder !== null
      ? `Locked by ${holder} — select for details`
      : readOnlyRole
        ? "View only — select for details"
        : "Not locked — select for details"}
    aria-label={holder !== null
      ? `Locked by ${holder}`
      : readOnlyRole
        ? "View only"
        : "Not locked"}
  >
    <span class="swap swap-rotate {holder !== null ? 'swap-active' : ''}">
      <span class="swap-on"><Icon icon={lockedIcon} class="h-4 w-4" /></span>
      <span class="swap-off">
        <Icon
          icon={readOnlyRole ? viewOnlyIcon : unlockedIcon}
          class="h-4 w-4"
        />
      </span>
    </span>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    tabindex="0"
    class="dropdown-content z-50 card shadow-(--shadow-overlay) p-4 w-96 max-w-[90vw] text-left text-sm font-normal"
  >
    {#if holder !== null}
      <p class="font-semibold">
        Locked by
        {#if mine}you{:else}<span
            class="font-mono font-normal [overflow-wrap:anywhere]"
          >
            {holder}
          </span>{/if}
      </p>
      <p class="text-base-content/60 mt-1">
        {mine
          ? "Your edits hold the project. Anyone else sees it read-only."
          : "The project is read-only until they let go."}
      </p>
    {:else if !readOnlyRole}
      <p class="font-semibold">Not locked</p>
      <p class="text-base-content/60 mt-1">
        Nobody holds this project. Your first edit takes the lock.
      </p>
    {/if}
    {#if readOnlyRole}
      <p class="font-semibold {holder !== null ? 'mt-3' : ''}">View only</p>
      <p class="text-base-content/60 mt-1">
        You can read this project. To change it, ask one of its owners to make
        you an editor.
      </p>
    {/if}
    <div class="mt-3 pt-3 border-t border-line flex items-center gap-2">
      <span class="text-base-content/60 min-w-0">
        You are
        <span class="font-mono [overflow-wrap:anywhere]">
          {me ?? "unknown"}
        </span>
      </span>
      <button
        type="button"
        class="btn btn-ghost btn-xs ml-auto shrink-0"
        onclick={handleRename}
      >
        Rename
      </button>
      {#if mine}
        <button
          type="button"
          class="btn btn-warning btn-xs shrink-0"
          onclick={() => void handleUnlock()}
          disabled={unlocking}
        >
          {unlocking ? "Unlocking…" : "Unlock"}
        </button>
      {/if}
    </div>
  </div>
</div>
