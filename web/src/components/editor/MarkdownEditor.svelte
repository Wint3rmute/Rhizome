<script lang="ts">
  // A text box for Markdown with two modes: formatted text (Tiptap) and the
  // Markdown source. The value is Markdown in both, and completion works the
  // same in both. Rich is the default; the choice is remembered.
  //
  // The rich mode loads on demand. Until it has, or if it cannot, the box is
  // the plain one, and it is not swapped under someone already typing. A text
  // the rich mode would damage opens as Markdown, with a note.
  import { onMount, type Snippet, untrack } from "svelte";
  import type { Completion, CompletionItem, TextField } from "./completion";
  import { getEditorMode, setEditorMode } from "./editorMode";
  import { loadRichEditor, richEditor } from "./loadRichEditor";

  interface Props {
    value: string;
    label: string;
    placeholder?: string;
    disabled?: boolean;
    autofocus?: boolean;
    completion?: Completion;
    /** Told the text as it is typed. */
    oninput?: (value: string) => void;
    /** Keys the completion list did not take. */
    onkeydown?: (event: KeyboardEvent) => void;
    /** The focus left the box and its buttons. */
    onblur?: () => void;
    /** For long texts: an editor for the source in place of the plain box,
     * given the text and a function to call with every edit. The box then
     * fills the height of its flex column. */
    source?: Snippet<[value: string, edit: (value: string) => void]>;
  }

  let {
    value = $bindable(),
    label,
    placeholder = "",
    disabled = false,
    autofocus = false,
    completion,
    oninput,
    onkeydown,
    onblur,
    source,
  }: Props = $props();

  let mode = $state<"rich" | "markdown">("markdown");
  let unsupported = $state(false);
  let failed = $state(false);
  /** The rich mode is on its way: nothing to put up yet for a long text. */
  let preparing = $state(false);
  let typed = false;
  /** The text as last seen here, to tell a change made outside. */
  let seen = value;
  let field = $state.raw<TextField | null>(null);
  let area = $state<HTMLTextAreaElement | null>(null);
  /** Focus the box once it is there: on opening, or after a mode change. */
  // svelte-ignore state_referenced_locally
  let focusNext = $state(autofocus);

  const Rich = $derived(mode === "rich" ? richEditor()?.RichTextField : null);

  /** Shows the rich mode if it is loaded and can hold the text. */
  function showRich(): void {
    const rich = richEditor();
    if (!rich) return;
    unsupported = !rich.canEditRich(value);
    if (unsupported) return;
    if (document.activeElement === area && area !== null) focusNext = true;
    mode = "rich";
  }

  async function prepareRich(): Promise<void> {
    failed = false;
    try {
      await loadRichEditor();
    } catch {
      failed = true;
    }
  }

  // A text set from outside starts in the preferred mode again, if it can.
  $effect(() => {
    if (value === seen) return;
    seen = value;
    untrack(() => {
      typed = false;
      if (getEditorMode() !== "rich") return;
      mode = "markdown";
      showRich();
    });
  });

  export function focus(): void {
    if (field) field.focus();
    else focusNext = true;
  }

  if (getEditorMode() === "rich") showRich();
  onMount(() => {
    if (mode === "rich" || unsupported || getEditorMode() !== "rich") return;
    let gone = false;
    preparing = true;
    void prepareRich().then(() => {
      if (gone) return;
      preparing = false;
      if (!typed) showRich();
    });
    return () => (gone = true);
  });

  async function switchMode(): Promise<void> {
    close();
    if (mode === "rich") {
      setEditorMode("markdown");
      focusNext = true;
      mode = "markdown";
      return;
    }
    setEditorMode("rich");
    await prepareRich();
    focusNext = true;
    showRich();
  }

  // The plain box as a `TextField`.
  $effect(() => {
    if (area === null) return;
    const target = area;
    const own: TextField = {
      focus: () => target.focus(),
      textBefore: () =>
        target.selectionStart === target.selectionEnd
          ? target.value.slice(0, target.selectionStart)
          : null,
      replaceBefore(length, insert) {
        const caret = target.selectionStart;
        target.focus();
        target.setRangeText(insert, caret - length, caret, "end");
        value = target.value;
        seen = value;
        oninput?.(value);
      },
    };
    field = own;
    if (untrack(() => focusNext)) {
      target.focus();
      focusNext = false;
    }
    return () => {
      // Eager: a teardown reads state as it was before the change behind it,
      // which would miss that the rich box has taken over.
      if ($state.eager(field) === own) field = null;
    };
  });

  let suggestions = $state<CompletionItem[]>([]);
  let active = $state(0);
  let lookup = 0;
  /** What `suggestions` are for, or will be once they are here. */
  let sought: string | null = null;

  function close(): void {
    lookup++;
    sought = null;
    suggestions = [];
  }

  function matched(): { query: string; start: number; before: string } | null {
    const before = field?.textBefore() ?? null;
    if (before === null) return null;
    const match = completion?.match(before) ?? null;
    return match && { ...match, before };
  }

  /** Re-reads the name being typed at the caret and looks it up. */
  function track(): void {
    const match = matched();
    if (match === null || !completion) {
      close();
      return;
    }
    // The caret moving with an edit asks for the same name again.
    if (match.query === sought) return;
    // The old suggestions are for another name: Enter must not pick one.
    close();
    sought = match.query;
    const seq = lookup;
    completion
      .search(match.query)
      .then((found) => {
        if (seq !== lookup) return;
        suggestions = found;
        active = 0;
      })
      .catch(() => {
        if (seq === lookup) suggestions = [];
      });
  }

  function choose(item: CompletionItem): void {
    const match = matched();
    if (match === null) return;
    field?.replaceBefore(match.before.length - match.start, `${item.insert} `);
    close();
  }

  function edited(): void {
    typed = true;
    seen = value;
    oninput?.(value);
    track();
  }

  /** Handles a key in either mode; true when it was used here. */
  function keydown(event: KeyboardEvent): boolean {
    if (suggestions.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        active = (active + step + suggestions.length) % suggestions.length;
        return true;
      }
      const picked = suggestions[active];
      if ((event.key === "Enter" || event.key === "Tab") && picked) {
        event.preventDefault();
        choose(picked);
        return true;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return true;
      }
    }
    onkeydown?.(event);
    return event.defaultPrevented;
  }
</script>

<div
  class={["flex flex-col gap-1", source && "flex-1 min-h-0"]}
  onfocusout={(event) => {
    const to = event.relatedTarget;
    if (!(to instanceof Node && event.currentTarget.contains(to))) onblur?.();
  }}
>
  <div class={["relative", source && "flex-1 min-h-0 flex flex-col"]}>
    {#if Rich}
      <Rich
        bind:value
        bind:field
        {label}
        {placeholder}
        {disabled}
        autofocus={focusNext}
        fill={source !== undefined}
        oninput={edited}
        oncaret={track}
        onkeydown={keydown}
      />
    {:else if source}
      {#if preparing}
        <span class="loading loading-spinner loading-sm" role="status">
          Loading the editor…
        </span>
      {:else}
        {@render source(value, (next) => {
          value = next;
          edited();
        })}
      {/if}
    {:else}
      <textarea
        bind:this={area}
        bind:value={
          () => value,
          (next) => {
            seen = next;
            value = next;
          }
        }
        class="textarea textarea-sm w-full min-h-20"
        aria-label={label}
        {placeholder}
        {disabled}
        oninput={edited}
        onclick={track}
        onkeyup={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") track();
        }}
        onkeydown={keydown}></textarea>
    {/if}
    {#if suggestions.length > 0 && completion}
      <ul
        class="menu menu-sm bg-base-100 rounded-box shadow absolute left-0 right-0 top-full z-20 mt-1 p-1"
        role="listbox"
        aria-label={completion.label}
        data-testid="completion-suggestions"
      >
        {#each suggestions as item, index (item.insert)}
          <li>
            <button
              type="button"
              role="option"
              aria-selected={index === active}
              class={[index === active && "menu-active"]}
              onmousedown={(event) => {
                event.preventDefault();
                choose(item);
              }}
            >
              <span class="font-medium">{item.insert}</span>
              <span class="truncate opacity-70">{item.detail}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  <div class="flex items-center justify-between gap-2 text-xs text-muted">
    <span role="status">
      {#if unsupported}
        This text has formatting only Markdown mode can keep.
      {:else if failed}
        The rich text editor could not load.
      {/if}
    </span>
    <button
      type="button"
      class="btn btn-ghost btn-xs"
      {disabled}
      onclick={switchMode}
    >
      {mode === "rich" ? "Switch to Markdown" : "Switch to rich text"}
    </button>
  </div>
</div>
