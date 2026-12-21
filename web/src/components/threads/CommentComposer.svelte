<script lang="ts">
  // A comment box with @mention completion: typing `@` and the start of a
  // handle lists matching users and groups; Enter or a click puts the handle
  // in. Ctrl/Cmd+Enter submits.
  import { tick } from "svelte";
  import { SharingClient } from "../../account/sharing";
  import { mentionCompletion } from "../../threads/mentionCompletion";
  import MarkdownEditor from "../editor/MarkdownEditor.svelte";

  interface Props {
    /** Called with the trimmed text; resolve to clear the box. */
    onSubmit: (body: string) => Promise<void>;
    onCancel?: (() => void) | undefined;
    submitLabel?: string;
    placeholder?: string;
    /** Text to start from (editing a comment). */
    initial?: string;
    /** Looks handles up; the browser's server by default. */
    sharing?: SharingClient;
    autofocus?: boolean;
    /** Told the text as it is typed, so a host can keep an unsent draft. */
    onInput?: (text: string) => void;
  }

  let {
    onSubmit,
    onCancel,
    submitLabel = "Comment",
    placeholder = "Write a comment… @mention people or groups",
    initial = "",
    sharing = new SharingClient(),
    autofocus = false,
    onInput,
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  let text = $state(initial);
  let busy = $state(false);
  let failure = $state<string | null>(null);
  let editor = $state<MarkdownEditor | null>(null);
  const completion = $derived(mentionCompletion(sharing));

  async function submit(): Promise<void> {
    const body = text.trim();
    if (body === "" || busy) return;
    busy = true;
    failure = null;
    let sent = false;
    try {
      await onSubmit(body);
      text = "";
      sent = true;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
    if (!sent) return;
    // Sending disabled the box; give the caret back for the next comment. The
    // host may have taken the box away by now.
    await tick();
    editor?.reset();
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
    bind:value={text}
    label="Comment"
    {placeholder}
    {autofocus}
    {completion}
    disabled={busy}
    oninput={(typed) => onInput?.(typed)}
    onkeydown={keydown}
  />
  {#if failure !== null}
    <p class="text-xs text-error" role="alert">
      {failure}
    </p>
  {/if}
  <div class="flex justify-end gap-2">
    {#if onCancel}
      <button type="button" class="btn btn-ghost btn-sm" onclick={onCancel}>
        Cancel
      </button>
    {/if}
    <button
      type="submit"
      class="btn btn-primary btn-sm"
      disabled={busy || text.trim() === ""}
    >
      {submitLabel}
    </button>
  </div>
</form>
