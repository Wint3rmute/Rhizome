<script lang="ts">
  // A comment box with @mention completion: typing `@` and the start of a
  // handle lists matching users and groups; Enter or a click puts the handle
  // in. Ctrl/Cmd+Enter submits.
  import { tick } from "svelte";
  import { SharingClient } from "../../account/sharing";
  import { CommentDraft } from "../../threads/commentDraft.svelte";
  import { mentionCompletion } from "../../threads/mentionCompletion";
  import MarkdownEditor from "../editor/MarkdownEditor.svelte";

  interface Props {
    /** Called with the trimmed text; reject to have it back in the box. */
    onSubmit: (body: string) => Promise<void>;
    onCancel?: (() => void) | undefined;
    /** Offers to throw the text away once there is some. */
    onDiscard?: (() => void) | undefined;
    submitLabel?: string;
    placeholder?: string;
    /** Text to start from (editing a comment). */
    initial?: string;
    autofocus?: boolean;
    /** Keeps the text for a host that may take the box away; `initial` does
     * not apply then. */
    draft?: CommentDraft;
  }

  let {
    onSubmit,
    onCancel,
    onDiscard,
    submitLabel = "Comment",
    placeholder = "Write a comment… @mention people or groups",
    initial = "",
    autofocus = false,
    draft = new CommentDraft(initial),
  }: Props = $props();

  let editor = $state<MarkdownEditor | null>(null);
  const completion = mentionCompletion(new SharingClient());

  async function submit(): Promise<void> {
    if (!(await draft.submit(onSubmit))) return;
    // Give the caret back for the next comment, unless the host has taken the
    // box away by now.
    await tick();
    editor?.focus();
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
    }
  }
</script>

<form
  class="flex flex-col gap-2"
  data-testid="comment-composer"
  onsubmit={(event) => {
    event.preventDefault();
    void submit();
  }}
>
  <MarkdownEditor
    bind:this={editor}
    bind:value={draft.text}
    label="Comment"
    {placeholder}
    {autofocus}
    {completion}
    onkeydown={keydown}
  />
  {#if draft.sending !== null}
    <p class="truncate text-xs text-muted" role="status">
      Sending: {draft.sending}
    </p>
  {:else if draft.failure !== null}
    <p class="text-xs text-error" role="alert">
      {draft.failure}
    </p>
  {/if}
  <div class="flex justify-end gap-2">
    {#if onCancel}
      <button type="button" class="btn btn-ghost btn-sm" onclick={onCancel}>
        Cancel
      </button>
    {/if}
    {#if onDiscard && draft.sending === null && draft.text.trim() !== ""}
      <button type="button" class="btn btn-ghost btn-sm" onclick={onDiscard}>
        Discard
      </button>
    {/if}
    <button
      type="submit"
      class="btn btn-primary btn-sm"
      disabled={draft.sending !== null || draft.text.trim() === ""}
    >
      {submitLabel}
    </button>
  </div>
</form>
