<script lang="ts">
  // The dialog for the first comment of a new thread, once a spot of the
  // view was chosen (`ui.pending`).
  import type { ThreadsUi } from "../../threads/threadsUi.svelte";
  import CommentComposer from "./CommentComposer.svelte";
  let { ui, view }: { ui: ThreadsUi; view: string } = $props();
  function show(dialog: HTMLDialogElement) {
    dialog.showModal();
  }
  function cancel() {
    ui.pending = null;
  }
</script>

{#if ui.pending}
  {const anchor = $derived(ui.pending)}
  <dialog
    class="modal"
    {@attach show}
    oncancel={cancel}
    aria-label="New comment"
  >
    <div
      class="modal-box flex flex-col gap-3 text-wrap"
      data-testid="new-thread-form"
    >
      <h2 class="font-semibold">
        New comment on {anchor.kind === "node"
          ? anchor.node
          : anchor.kind === "connection"
            ? anchor.connection
            : view}
      </h2>
      <CommentComposer
        autofocus
        submitLabel="Start thread"
        placeholder="What do you want to discuss? @mention people or groups"
        onCancel={cancel}
        onSubmit={async (body) => {
          const thread = await ui.store.start(view, anchor, body);
          ui.started(thread.id);
        }}
      />
    </div>
  </dialog>
{/if}
