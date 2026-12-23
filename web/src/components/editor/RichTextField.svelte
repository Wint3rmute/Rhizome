<script lang="ts">
  // The rich mode of `MarkdownEditor`: a Tiptap editor whose value is
  // Markdown. `value` only changes when someone edits, so opening a text
  // never rewrites it, and undoing every edit gives the original back.
  import type { Editor } from "@tiptap/core";
  import { onMount, untrack } from "svelte";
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
    /** Fill the height there is, instead of growing with the text. */
    fill: boolean;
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
      element: host,
      editable: !disabled,
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": label,
          class: `textarea textarea-sm markdown prose prose-sm rich-text block w-full max-w-none overflow-auto wrap-break-word min-h-20 ${fill ? "h-full" : "h-auto max-h-96"}`,
        },
        handleDOMEvents: {
          // True keeps the key from the editor, which has a use for Escape
          // and would stop it from closing the popup around the box.
          keydown: (_view, event) =>
            !event.isComposing && (onkeydown(event) || event.key === "Escape"),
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
    // A long text is read from its top.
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

  const FORMATS = $derived([
    // For long texts, which have sections. Lucide's set here has no icon for
    // it, nor for bold: their first letters do.
    ...(fill
      ? [
          {
            label: "Heading",
            icon: null,
            name: "heading",
            run: (target: Editor) =>
              target.chain().focus().toggleHeading({ level: 2 }).run(),
          },
        ]
      : []),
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
  ]);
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
<div class={["relative", fill && "flex-1 min-h-0", disabled && "opacity-60"]}>
  <div bind:this={host} class={[fill && "h-full"]}></div>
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
  /* Tiptap makes the editable element itself. */
  div :global(.rich-text > :first-child) {
    margin-top: 0;
  }
  div :global(.rich-text > :last-child) {
    margin-bottom: 0;
  }
  /* Every item holds a paragraph here; readers see a tight list. */
  div :global(.rich-text li > p) {
    margin-block: 0;
  }
  /* The text area's own padding and border (daisyUI `textarea-sm`). */
  .rich-text-placeholder {
    padding: 0.5rem 0.75rem;
    border: var(--hairline) solid transparent;
    font-size: 13px;
  }
</style>
