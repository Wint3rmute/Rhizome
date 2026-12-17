<script lang="ts">
  import type { ThreadsUi } from "../../threads/threadsUi.svelte";
  import { projectThreads } from "../../threads/projectThreads.svelte";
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
  {@const anchor = ui.pending}
  <dialog class="modal" use:show oncancel={cancel} aria-label="New comment">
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
