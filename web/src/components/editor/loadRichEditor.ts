// Loads the rich text mode (Tiptap, by far the largest part of a text box)
// the first time a text box needs it, and keeps it for the next ones.

async function importRichEditor() {
  const [field, markdown] = await Promise.all([
    import("./RichTextField.svelte"),
    import("./richMarkdown"),
  ]);
  return { RichTextField: field.default, canEditRich: markdown.canEditRich };
}

type RichEditor = Awaited<ReturnType<typeof importRichEditor>>;

let loaded: RichEditor | null = null;

/** The rich mode if it has loaded. */
export function richEditor(): RichEditor | null {
  return loaded;
}

export async function loadRichEditor(): Promise<void> {
  loaded ??= await importRichEditor();
}
