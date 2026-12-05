<script lang="ts">
  import Modal from "../../../../components/Modal.svelte";
  import type { RenameRequest } from "./inventory";

  // Confirmation before renaming a system, a component definition or a
  // protocol. Each label is an address other parts of the project use (a
  // system's in every `system/instance/…` key and `/system/…` path, a
  // definition's in every `source` that places it, a protocol's in every port
  // and `encapsulates` naming it), so the dialog lists what follows the
  // rename and what it cannot reach, and the rename runs only on Rename.
  //
  // Presentation only: Inventory computes the impact (`systemRenameImpact`,
  // `definitionRenameImpact`, `protocolRenameImpact`) and runs the op on
  // confirm.
  interface Props {
    /** The rename asked for; `null` keeps the dialog closed. */
    request: RenameRequest | null;
    onconfirm: () => void | Promise<void>;
    onclose: () => void;
  }

  let { request, onconfirm, onclose }: Props = $props();

  let submitting = $state(false);

  // Long placement lists are cut here; the count still says how many.
  const SHOWN_PLACEMENTS = 5;

  let noun = $derived(request?.kind ?? "system");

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

{#snippet pathList(paths: readonly string[], shown: number)}
  {#each paths.slice(0, shown) as path, i (path)}
    <code class="inline-code">{path}</code>{i <
    Math.min(paths.length, shown) - 1
      ? ", "
      : ""}
  {/each}{#if paths.length > shown}, and {paths.length - shown} more{/if}
{/snippet}

<Modal
  open={request !== null}
  {onclose}
  title="Rename {noun}"
  testid="rename-confirm-modal"
  width="lg"
>
  {#if request !== null}
    <div
      class="overflow-y-auto flex-1 py-4 pr-1 flex flex-col gap-3 text-sm"
      data-testid="rename-confirm-details"
    >
      <p>
        Rename {noun}
        <code class="inline-code font-bold">{request.from}</code>
        to
        <code class="inline-code font-bold">{request.to}</code>?
      </p>

      <div>
        <p class="font-semibold mb-1">Updated with it</p>
        <ul class="list-disc pl-5 flex flex-col gap-1">
          {#if request.kind === "system"}
            <li data-testid="rename-system-paths">
              Connection paths that start at the system (<code
                class="inline-code"
              >
                /{request.from}/…
              </code>) in
              <code class="inline-code">main.hcl</code>.
            </li>
            <li data-testid="rename-system-views">
              {#if request.impact.views.length === 0}
                No view is bound to this system.
              {:else}
                {plural(request.impact.views.length, "view", "views")} bound to it:
                {@render pathList(
                  request.impact.views,
                  request.impact.views.length,
                )}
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
                <code class="inline-code">{request.from}/…</code> to
                <code class="inline-code">{request.to}/…</code>; their diagram
                layout follows in every view.
              {/if}
            </li>
          {:else if request.kind === "protocol"}
            <li data-testid="rename-protocol-ports">
              {#if request.impact.ports.length === 0}
                No port speaks this protocol yet.
              {:else}
                {plural(request.impact.ports.length, "port", "ports")} that name it
                as their
                <code class="inline-code">protocol</code>: {@render pathList(
                  request.impact.ports,
                  SHOWN_PLACEMENTS,
                )}.
              {/if}
            </li>
            {#if request.impact.carriers.length > 0}
              <li data-testid="rename-protocol-carriers">
                The <code class="inline-code">encapsulates</code> of
                {plural(
                  request.impact.carriers.length,
                  "protocol",
                  "protocols",
                )}
                carrying it: {@render pathList(
                  request.impact.carriers,
                  request.impact.carriers.length,
                )}.
              </li>
            {/if}
          {:else}
            <li data-testid="rename-definition-placements">
              {#if request.impact.placements.length === 0}
                Nothing places this definition yet.
              {:else}
                {plural(
                  request.impact.placements.length,
                  "placement",
                  "placements",
                )}
                that name it as their
                <code class="inline-code">source</code>: {@render pathList(
                  request.impact.placements,
                  SHOWN_PLACEMENTS,
                )}. Their names and diagram layout stay as they are.
              {/if}
            </li>
            <li data-testid="rename-definition-nodes">
              Diagram nodes of the definition itself (<code class="inline-code">
                node "{request.from}"
              </code>) in every view.
            </li>
          {/if}
          {#if request.impact.hasDocs}
            <li data-testid="rename-docs">
              The description moves from
              <code class="inline-code">docs/{request.from}.md</code> to
              <code class="inline-code">docs/{request.to}.md</code>.
            </li>
          {/if}
        </ul>
      </div>

      <div
        role="alert"
        class="alert alert-warning alert-soft text-base-content text-sm items-start"
        data-testid="rename-not-updated"
      >
        <div>
          <p class="font-semibold mb-1">Not updated</p>
          <p>
            Anything outside the model that names
            <code class="inline-code">{request.from}</code>: links and bookmarks
            to its pages, mentions in documentation text, and scripts or tools
            that read the model. They will point at a {noun} that no longer exists.
          </p>
          {#if request.impact.defaultView !== null}
            <p class="mt-2" data-testid="rename-default-view">
              The view
              <code class="inline-code">{request.impact.defaultView}</code>
              keeps its name, so it is no longer shown as this {noun}'s diagram
              here (that is
              <code class="inline-code">views/{request.to}.hcl</code>).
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
      data-testid="rename-confirm"
    >
      Rename {noun}
    </button>
  {/snippet}
</Modal>
