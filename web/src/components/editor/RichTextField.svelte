<script lang="ts">
  // The rich mode of `MarkdownEditor`: a Tiptap editor whose value is
  // Markdown. `value` only changes when someone edits, so opening a text
  // never rewrites it, and undoing every edit gives the original back.
  import type { Editor } from "@tiptap/core";
  import { onMount, untrack } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import type { ClassValue } from "svelte/elements";
  import { builtin } from "../../iconHelper";
  import Icon from "../Icon.svelte";
  import type { TextField } from "./completion";
  import {
    createEditor,
    setMarkdown,
    type Source,
    toMarkdown,
  } from "./richMarkdown";

  interface Props {
    value: string;
    label: string;
    placeholder: string;
    disabled: boolean;
    autofocus: boolean;
    /** A long text, read from its top. */
    fill: boolean;
    /** What the box shares with the one of the Markdown mode. */
    boxClass: ClassValue;
    keepHeight: Attachment<HTMLElement>;
    field: TextField | null;
    /** An edit by the person writing. */
    oninput: () => void;
    /** The caret moved without an edit. */
    oncaret: () => void;
    /** Return true to keep the key from the editor. */
    onkeydown: (event: KeyboardEvent) => boolean;
  }

  let {
    value = $bindable(),
    label,
    placeholder,
    disabled,
    autofocus,
    fill,
    boxClass,
    keepHeight,
    field = $bindable(),
    oninput,
    oncaret,
    onkeydown,
  }: Props = $props();

  let host: HTMLDivElement;
  let editor = $state.raw<Editor | null>(null);
  // Tiptap changes in place; a new object here makes what reads it follow.
  let revision = $state.raw({});
  /** The value as last loaded, and what it saves as untouched. */
  let loaded: { value: string; saved: string; source?: Source } = {
    value: "",
    saved: "",
  };
  /** The value this editor last gave out or took in. */
  let current = "";

  function load(target: Editor, markdown: string): void {
    const source = setMarkdown(target, markdown);
    const saved = toMarkdown(target.state.doc, source);
    loaded = { value: markdown, saved, source };
    current = markdown;
    revision = {};
  }

  onMount(() => {
    const created = createEditor("", {
      element: { mount: host },
      editable: !disabled,
      editorProps: {
        handleDOMEvents: {
          // True keeps the key from the editor, which has a use for Escape
          // and would stop it from closing the popup around the box.
          keydown: (_view, event) =>
            !event.isComposing && (onkeydown(event) || event.key === "Escape"),
          // True keeps the press from the editor too, which cancels every one:
          // on the box's corner, the browser has to resize the box.
          mousedown: (view, event) => {
            const { right, bottom } = view.dom.getBoundingClientRect();
            return event.clientX > right - 16 && event.clientY > bottom - 16;
          },
        },
      },
      onTransaction: () => (revision = {}),
      onUpdate: ({ editor: changed }) => {
        const saved = toMarkdown(changed.state.doc, loaded.source);
        const next = saved === loaded.saved ? loaded.value : saved;
        if (next === current) return;
        current = next;
        value = next;
        oninput();
      },
      onSelectionUpdate: () => oncaret(),
    });
    load(created, value);
    editor = created;
    const own: TextField = {
      focus: () => created.commands.focus(),
      textBefore() {
        const { empty, $from: caret } = created.state.selection;
        if (!empty || created.isActive("code") || caret.parent.type.spec.code) {
          return null;
        }
        // One character per position, so offsets in the text are offsets in
        // the document.
        return caret.parent.textBetween(0, caret.parentOffset, null, "\ufffc");
      },
      replaceBefore(length, insert) {
        const { from } = created.state.selection;
        created
          .chain()
          .focus()
          .command(({ tr }) => {
            tr.insertText(insert, from - length, from);
            return true;
          })
          .run();
      },
    };
    field = own;
    if (autofocus) created.commands.focus(fill ? "start" : "end");
    return () => {
      // Eager: a teardown reads state as it was before the change behind it,
      // which would miss that the plain box has taken over.
      if ($state.eager(field) === own) field = null;
      created.destroy();
    };
  });

  // A value set from outside, such as clearing the box after sending.
  $effect(() => {
    const target = editor;
    const next = value;
    if (target && next !== current) untrack(() => load(target, next));
  });

  $effect(() => {
    const editable = !disabled;
    untrack(() => editor)?.setEditable(editable, false);
  });

  const empty = $derived((void revision, editor?.isEmpty ?? true));

  // Lucide's set here has no icon for headings nor for bold: their first
  // letters do.
  const FORMATS = [
    {
      label: "Heading",
      icon: null,
      name: "heading",
      run: (target: Editor) =>
        target.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      label: "Bold",
      icon: null,
      name: "bold",
      run: (target: Editor) => target.chain().focus().toggleBold().run(),
    },
    {
      label: "Italic",
      icon: "italic",
      name: "italic",
      run: (target: Editor) => target.chain().focus().toggleItalic().run(),
    },
    {
      label: "Code",
      icon: "code",
      name: "code",
      run: (target: Editor) => target.chain().focus().toggleCode().run(),
    },
    {
      label: "Bulleted list",
      icon: "list",
      name: "bulletList",
      run: (target: Editor) => target.chain().focus().toggleBulletList().run(),
    },
    {
      label: "Numbered list",
      icon: "list-ordered",
      name: "orderedList",
      run: (target: Editor) => target.chain().focus().toggleOrderedList().run(),
    },
    {
      label: "Quote",
      icon: "text-quote",
      name: "blockquote",
      run: (target: Editor) => target.chain().focus().toggleBlockquote().run(),
    },
  ];
</script>

<div class="mb-1 flex gap-1" role="toolbar" aria-label="Formatting">
  {#each FORMATS as format (format.name)}
    {const active = $derived(
      (void revision, editor?.isActive(format.name) ?? false),
    )}
    <button
      type="button"
      class={["icon-btn icon-btn-md", active && "bg-base-300"]}
      aria-label={format.label}
      title={format.label}
      aria-pressed={active}
      {disabled}
      onmousedown={(event) => event.preventDefault()}
      onclick={() => editor && format.run(editor)}
    >
      {#if format.icon === null}
        <span class="text-sm font-bold">{format.label[0]}</span>
      {:else}
        <Icon icon={builtin(format.icon)} />
      {/if}
    </button>
  {/each}
</div>
<div class={["relative flex grow flex-col", disabled && "opacity-40"]}>
  <div
    bind:this={host}
    {@attach keepHeight}
    class={[
      "markdown prose prose-sm rich-text max-w-none overflow-auto wrap-break-word",
      boxClass,
    ]}
    role="textbox"
    aria-multiline="true"
    aria-label={label}
  ></div>
  {#if empty}
    <span
      class="rich-text-placeholder pointer-events-none absolute inset-x-0 top-0 truncate text-muted"
      aria-hidden="true"
    >
      {placeholder}
    </span>
  {/if}
</div>

<style>
  .rich-text > :global(:first-child) {
    margin-top: 0;
  }
  .rich-text > :global(:last-child) {
    margin-bottom: 0;
  }
  /* Every item holds a paragraph here; readers see a tight list. */
  .rich-text :global(li > p) {
    margin-block: 0;
  }
  /* The text area's own padding and border (daisyUI `textarea-sm`). */
  .rich-text-placeholder {
    padding: 0.5rem 0.75rem;
    border: var(--hairline) solid transparent;
    font-size: 13px;
  }
</style>
