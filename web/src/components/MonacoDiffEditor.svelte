<script lang="ts">
  import * as monaco from "monaco-editor";
  import "./monacoWorker";
  import { untrack } from "svelte";
  import { surfaceTheme, themeData } from "./monacoTheme";

  // Two versions of a file side by side, read-only: Monaco's diff editor in
  // the same theme as the code editor (./MonacoEditor.svelte). The Code page
  // shows it to compare a file with a past revision or a baseline.
  interface Props {
    /** The older text, on the left. */
    original: string;
    /** The newer text, on the right. */
    modified: string;
    language?: string;
    /** Background tone, as MonacoEditor's. Create-time only. */
    surface?: "base-100" | "base-200" | "base-300";
  }

  let {
    original,
    modified,
    language = "plaintext",
    surface = "base-100",
  }: Props = $props();

  let host: HTMLDivElement;
  let models = $state<{
    original: monaco.editor.ITextModel;
    modified: monaco.editor.ITextModel;
  } | null>(null);

  $effect(() => {
    const { themeName, background } = surfaceTheme(untrack(() => surface));
    monaco.editor.defineTheme(themeName, themeData(background));
    const diff = monaco.editor.createDiffEditor(host, {
      readOnly: true,
      originalEditable: false,
      renderSideBySide: true,
      automaticLayout: true,
      theme: themeName,
      fontFamily: getComputedStyle(document.documentElement)
        .getPropertyValue("--font-mono")
        .trim(),
      fontSize: 13,
      lineHeight: 20,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
    });
    const created = {
      original: monaco.editor.createModel(
        untrack(() => original),
        language,
      ),
      modified: monaco.editor.createModel(
        untrack(() => modified),
        language,
      ),
    };
    diff.setModel(created);
    models = created;

    // Follow the page's theme, as the code editor does.
    const observer = new MutationObserver(() => {
      monaco.editor.defineTheme(themeName, themeData(background));
      monaco.editor.setTheme(themeName);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    return () => {
      observer.disconnect();
      models = null;
      diff.dispose();
      created.original.dispose();
      created.modified.dispose();
    };
  });

  // New texts (another file, a reloaded revision) keep the editor alive.
  $effect(() => {
    if (models === null) return;
    if (models.original.getValue() !== original) {
      models.original.setValue(original);
    }
    if (models.modified.getValue() !== modified) {
      models.modified.setValue(modified);
    }
  });
</script>

<div
  bind:this={host}
  class="h-full w-full"
  data-testid="monaco-diff-editor"
></div>
