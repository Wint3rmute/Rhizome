<script lang="ts">
  // The Inventory's Delete tab body, shared by components and protocols: a
  // warning, a type-the-name confirmation, the danger button and, when the
  // object is still in use, the list of what blocks it. The form is always
  // shown and the blockers only disable it: a tab that hides its own action
  // reads as broken, and the list right below says why the button is grey.
  import type { ResolvedPathname } from "$app/types";
  import { builtin } from "../iconHelper";
  import Icon from "./Icon.svelte";

  export interface DeleteBlocker {
    key: string;
    text: string;
    /** Where to go to remove it; without one the row is plain text. */
    href?: ResolvedPathname | undefined;
  }

  let {
    label,
    blockers,
    blockersTitle,
    ondelete,
    testid,
    confirmTestid,
    inputId,
  }: {
    /** The object's name: shown in the warning and typed to confirm. */
    label: string;
    blockers: readonly DeleteBlocker[];
    /** Why the blockers block (the blocker list's heading). */
    blockersTitle: string;
    ondelete: () => Promise<unknown>;
    testid: string;
    confirmTestid: string;
    inputId: string;
  } = $props();

  const warningIcon = builtin("triangle-exclamation-point");

  let confirmText = $state("");
  let deleting = $state(false);
  // A half-typed name never carries over to the next object.
  $effect(() => {
    void label;
    confirmText = "";
  });
</script>

<div class="flex flex-col gap-3" data-testid={testid}>
  <p
    class="text-sm font-medium border border-error/40 bg-error/10 px-3 py-2 text-error-ink"
  >
    Delete <code class="inline-code">{label}</code> from the system model? This cannot
    be undone.
  </p>
  <div class="form-control">
    <label class="label py-1" for={inputId}>
      <span
        class="label-text text-xs font-semibold tracking-wider text-base-content/70"
      >
        Type "{label}" to confirm
      </span>
    </label>
    <input
      id={inputId}
      type="text"
      bind:value={confirmText}
      class="input input-sm w-full font-mono"
      autocomplete="off"
      disabled={blockers.length > 0}
    />
  </div>
  <button
    type="button"
    class="btn btn-sm btn-error"
    data-testid={confirmTestid}
    disabled={blockers.length > 0 || confirmText !== label || deleting}
    onclick={() => {
      deleting = true;
      void ondelete().finally(() => {
        deleting = false;
      });
    }}
  >
    {deleting ? "Deleting…" : "Confirm deletion"}
  </button>
  {#if blockers.length > 0}
    <!-- One connected surface: the header names the reason, each row is a
         blocker with the status bar's warning glyph. -->
    <div
      class="border border-warning/40 bg-warning/10 px-3 py-2"
      data-testid="inventory-delete-blockers"
    >
      <p
        class="text-xs font-semibold uppercase tracking-wider text-warning-ink"
      >
        {blockersTitle}
      </p>
      <ul class="mt-1 text-sm">
        {#each blockers as blocker (blocker.key)}
          <li class="flex items-center gap-2 min-w-0 py-0.5">
            <span
              class="grid w-4 shrink-0 place-items-center text-warning-ink"
              aria-hidden="true"
            >
              <Icon icon={warningIcon} class="h-3.5 w-3.5" />
            </span>
            {#if blocker.href}
              <a
                class="link link-hover truncate min-w-0 font-mono"
                href={blocker.href}
              >
                {blocker.text}
              </a>
            {:else}
              <span
                class="truncate min-w-0 flex-1 font-mono"
                title={blocker.text}
              >
                {blocker.text}
              </span>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</div>
