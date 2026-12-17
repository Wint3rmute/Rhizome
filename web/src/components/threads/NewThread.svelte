<script lang="ts">
  import type { ThreadsUi } from "../../threads/threadsUi.svelte";
  import { projectThreads } from "../../threads/projectThreads.svelte";
  import CommentComposer from "./CommentComposer.svelte";
  import Icon from "../Icon.svelte";
  import { builtin } from "../../iconHelper";

  let { ui, view }: { ui: ThreadsUi; view: string } = $props();
  function show(dialog: HTMLDialogElement) {
    dialog.showModal();
  }
  function cancel() {
    ui.pending = null;
    ui.placing = false;
  }
</script>

<button
  class="btn btn-ghost btn-sm"
  data-testid="new-thread"
  aria-label={ui.placing ? "Cancel placement" : "New thread"}
  title={ui.placing ? "Cancel placement" : "New thread"}
  onclick={() => (ui.placing = !ui.placing)}
>
  <Icon
    icon={builtin(ui.placing ? "x" : "message-square-plus")}
    class="size-4"
  />
  {#if ui.placing}<span data-testid="placing-hint">
      Click diagram or cancel
    </span>{/if}
</button>
{#if ui.pending}
  {@const anchor = ui.pending}
  <dialog class="modal" use:show oncancel={cancel} aria-label="New thread">
    <div
      class="modal-box flex flex-col gap-3 text-wrap"
      data-testid="new-thread-form"
    >
      <h2 class="font-semibold">
        New thread on {anchor.kind === "node"
          ? anchor.node
          : anchor.kind === "connection"
            ? anchor.connection
            : view}
      </h2>
      <CommentComposer
        autofocus
        submitLabel="Start thread"
        onCancel={cancel}
        onSubmit={async (body) => {
          const thread = await projectThreads.start(view, anchor, body);
          cancel();
          ui.preview(thread.id);
        }}
      />
    </div>
  </dialog>
{/if}
