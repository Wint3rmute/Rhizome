<script lang="ts">
  // A Markdown comment box with @mention completion: typing `@` and the
  // start of a handle lists matching users and groups; Enter or a click puts
  // the handle in. Ctrl/Cmd+Enter submits.
  import { tick } from "svelte";
  import { SharingClient, type Handle } from "../../account/sharing";
  import { completeMention, mentionAt } from "../../threads/threads";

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
    /** One line that grows, with the button beside it (the pin's popup). */
    compact?: boolean;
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
    compact = false,
    onInput,
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  let text = $state(initial);
  let busy = $state(false);
  let failure = $state<string | null>(null);
  let field = $state<HTMLTextAreaElement | null>(null);
  let mention = $state<{ query: string; start: number } | null>(null);
  let suggestions = $state<Handle[]>([]);
  let active = $state(0);
  let lookup = 0;

  $effect(() => {
    if (autofocus) field?.focus();
  });

  /** Re-reads the mention under the caret and looks it up. */
  function track(): void {
    const caret = field?.selectionStart ?? text.length;
    mention = mentionAt(text, caret);
    if (mention === null) {
      suggestions = [];
      return;
    }
    const seq = ++lookup;
    const query = mention.query;
    sharing
      .searchHandles(query)
      .then((found) => {
        if (seq !== lookup) return;
        suggestions = found.filter((handle) => !handle.deactivated).slice(0, 6);
        active = 0;
      })
      .catch(() => {
        if (seq === lookup) suggestions = [];
      });
  }

  function choose(handle: Handle): void {
    if (mention === null || field === null) return;
    const caret = field.selectionStart;
    const done = completeMention(text, mention.start, caret, handle.handle);
    text = done.text;
    onInput?.(text);
    mention = null;
    suggestions = [];
    const target = field;
    queueMicrotask(() => {
      target.focus();
      target.setSelectionRange(done.caret, done.caret);
    });
  }

  async function submit(): Promise<void> {
    const body = text.trim();
    if (body === "" || busy) return;
    busy = true;
    failure = null;
    try {
      await onSubmit(body);
      text = "";
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
    if (compact) {
      // Sending disabled the box; give the caret back for the next reply.
      await tick();
      field?.focus();
    }
  }

  function keydown(event: KeyboardEvent): void {
    if (suggestions.length > 0 && mention !== null) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        active = (active + step + suggestions.length) % suggestions.length;
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const picked = suggestions[active];
        if (picked) {
          event.preventDefault();
          choose(picked);
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        suggestions = [];
        mention = null;
        return;
      }
    }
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
  class={["flex gap-2", compact ? "flex-wrap items-end" : "flex-col"]}
  data-testid="comment-composer"
  onsubmit={(event) => {
    event.preventDefault();
    void submit();
  }}
>
  <div class={["relative", compact && "min-w-0 flex-1"]}>
    <textarea
      bind:this={field}
      bind:value={text}
      class={[
        "textarea textarea-sm w-full",
        compact
          ? "block min-h-7 max-h-32 resize-none py-1 leading-[18px] field-sizing-content"
          : "min-h-20",
      ]}
      rows={compact ? 1 : undefined}
      aria-label="Comment"
      {placeholder}
      disabled={busy}
      oninput={() => {
        onInput?.(text);
        track();
      }}
      onclick={track}
      onkeyup={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") track();
      }}
      onkeydown={keydown}></textarea>
    {#if suggestions.length > 0 && mention !== null}
      <ul
        class="menu menu-sm bg-base-100 rounded-box shadow absolute left-0 right-0 top-full z-20 mt-1 p-1"
        role="listbox"
        aria-label="People and groups"
        data-testid="mention-suggestions"
      >
        {#each suggestions as handle, index (handle.handle)}
          <li>
            <button
              type="button"
              role="option"
              aria-selected={index === active}
              class:menu-active={index === active}
              onmousedown={(event) => {
                event.preventDefault();
                choose(handle);
              }}
            >
              <span class="font-medium">@{handle.handle}</span>
              <span class="text-base-content/60 truncate">
                {handle.displayName}{handle.kind === "group" ? " · group" : ""}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  {#if failure !== null}
    <p
      class={["text-xs text-error", compact && "order-last w-full"]}
      role="alert"
    >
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
