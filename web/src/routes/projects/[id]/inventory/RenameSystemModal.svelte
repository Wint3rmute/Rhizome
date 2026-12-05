<script lang="ts">
  import Modal from "../../../../components/Modal.svelte";
  import type { SystemRenameImpact } from "./inventory";

  // Confirmation before a system rename. A system's label is part of every
  // address under it (`system/instance/…` keys, `/system/…` connection paths,
  // the views bound to it), so the dialog lists what follows the rename and
  // what it cannot reach, and the rename runs only on Rename.
  //
  // Presentation only: Inventory computes the impact (`systemRenameImpact`)
  // and runs the op on confirm.
  interface Props {
    /** The rename asked for; `null` keeps the dialog closed. */
    request: { from: string; to: string; impact: SystemRenameImpact } | null;
    onconfirm: () => void | Promise<void>;
    onclose: () => void;
  }

  let { request, onconfirm, onclose }: Props = $props();

  let submitting = $state(false);

  async function confirm(): Promise<void> {
    if (request === null || submitting) return;
    submitting = true;
    try {
      await onconfirm();
    } finally {
      submitting = false;
    }
  }

  function plural(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
  }
</script>

<Modal
  open={request !== null}
  {onclose}
  title="Rename system"
  testid="rename-system-modal"
  width="lg"
>
  {#if request !== null}
    <div
      class="overflow-y-auto flex-1 py-4 pr-1 flex flex-col gap-3 text-sm"
      data-testid="rename-system-details"
    >
      <p>
        Rename system
        <code class="font-mono font-bold">{request.from}</code>
        to
        <code class="font-mono font-bold">{request.to}</code>?
      </p>

      <div>
        <p class="font-semibold mb-1">Updated with it</p>
        <ul class="list-disc pl-5 flex flex-col gap-1">
          <li data-testid="rename-system-paths">
            Connection paths that start at the system (<code class="font-mono">
              /{request.from}/…
            </code>) in
            <code class="font-mono">main.hcl</code>.
          </li>
          <li data-testid="rename-system-views">
            {#if request.impact.views.length === 0}
              No view is bound to this system.
            {:else}
              {plural(request.impact.views.length, "view", "views")} bound to it:
              {#each request.impact.views as path, i (path)}
                <code class="font-mono">{path}</code>{i <
                request.impact.views.length - 1
                  ? ", "
                  : ""}
              {/each}
            {/if}
          </li>
          <li data-testid="rename-system-components">
            {#if request.impact.components === 0}
              No component is placed in this system yet.
            {:else}
              {plural(
                request.impact.components,
                "placed component",
                "placed components",
              )}
              change their path from
              <code class="font-mono">{request.from}/…</code> to
              <code class="font-mono">{request.to}/…</code>; their diagram
              layout follows in every view.
            {/if}
          </li>
          {#if request.impact.hasDocs}
            <li data-testid="rename-system-docs">
              The description moves from
              <code class="font-mono">docs/{request.from}.md</code> to
              <code class="font-mono">docs/{request.to}.md</code>.
            </li>
          {/if}
        </ul>
      </div>

      <div
        role="alert"
        class="alert alert-warning alert-soft text-base-content text-sm items-start"
        data-testid="rename-system-not-updated"
      >
        <div>
          <p class="font-semibold mb-1">Not updated</p>
          <p>
            Anything outside the model that names
            <code class="font-mono">{request.from}</code>: links and bookmarks
            to its pages, mentions in documentation text, and scripts or tools
            that read the model. They will point at a system that no longer
            exists.
          </p>
          {#if request.impact.defaultView !== null}
            <p class="mt-2" data-testid="rename-system-default-view">
              The view
              <code class="font-mono">{request.impact.defaultView}</code>
              keeps its name, so it is no longer shown as this system's diagram here
              (that is
              <code class="font-mono">views/{request.to}.hcl</code>).
            </p>
          {/if}
        </div>
      </div>

      <p class="text-base-content/60">
        You can undo the rename with Ctrl+Z (⌘Z on a Mac).
      </p>
    </div>
  {/if}

  {#snippet actions()}
    <button onclick={onclose} class="btn btn-sm btn-ghost">Cancel</button>
    <!--
      Focused on open, so Enter confirms and Escape cancels. Not a window
      Enter handler: the Enter that committed the name field opens this
      dialog, and would confirm it in the same keystroke (the field cancels
      that Enter's keypress for the same reason).
    -->
    <!-- svelte-ignore a11y_autofocus -->
    <button
      autofocus
      onclick={() => void confirm()}
      disabled={submitting}
      class="btn btn-sm btn-primary"
      data-testid="rename-system-confirm"
    >
      Rename system
    </button>
  {/snippet}
</Modal>
