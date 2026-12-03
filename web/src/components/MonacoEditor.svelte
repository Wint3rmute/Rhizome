<script lang="ts">
  import * as monaco from "monaco-editor";
  import { untrack } from "svelte";
  import { cssVarToHex } from "../css_var_to_hex";

  interface Props {
    value: string;
    language?: string;
    /** Makes the editor non-editable (reactive, unlike `options`). */
    readOnly?: boolean;
    /** Monaco options merged over the defaults below. Create-time only. */
    options?: monaco.editor.IStandaloneEditorConstructionOptions;
    /** The live editor, for callers that need `focus()` or a selection. */
    editor?: monaco.editor.IStandaloneCodeEditor | undefined;
    /**
     * Background tone. `"base-300"` is the recessed `sunken` tone, for an
     * editor embedded in a panel; the others draw on `surface`, as the
     * CodeEditor README asks. Create-time only, like `options`.
     */
    surface?: "base-100" | "base-200" | "base-300";
    /** Whole-line diagnostics to show as squiggles (reactive). */
    markers?: monaco.editor.IMarkerData[];
    /**
     * Hover contents for a 1-based line, or undefined for no hover.
     * Read at hover time (not tracked): a new callback every render never
     * rebuilds the editor, the way `options` would.
     */
    hoverForLine?: (lineNumber: number) => { value: string }[] | undefined;
  }

  let {
    value = $bindable(),
    language = "plaintext",
    readOnly = false,
    options = {},
    editor = $bindable(undefined),
    surface = "base-200",
    markers = [],
    hoverForLine = undefined,
  }: Props = $props();

  let editor_div: HTMLDivElement;

  // One theme per surface, snapshotted from the live design tokens so the
  // editor matches the page around it (the CodeEditor README's table). The
  // snapshot is a function, not a one-off: the tokens change under us
  // whenever `<html data-theme>` changes (a user theme toggle, the OS
  // preference flipping under "auto", Storybook's theme switcher), and
  // Monaco never re-reads them on its own — without re-snapshotting, the
  // editor keeps the theme it mounted with while the page around it moves on.
  function themeColors(backgroundVar: string): monaco.editor.IColors {
    return {
      "editor.background": cssVarToHex(backgroundVar),
      "editor.foreground": cssVarToHex("--ink"),
      "editor.lineHighlightBackground": cssVarToHex("--sunken"),
      "editorLineNumber.foreground": cssVarToHex("--muted"),
      "editorLineNumber.activeForeground": cssVarToHex("--ink"),
      "editorCursor.foreground": cssVarToHex("--accent"),
      "editor.selectionBackground": cssVarToHex("--accent-tint"),
      "editorIndentGuide.background1": cssVarToHex("--line"),
      "editorError.foreground": cssVarToHex("--error"),
      "editorWarning.foreground": cssVarToHex("--warning"),
      "editorWidget.background": cssVarToHex("--surface"),
      "editorWidget.border": cssVarToHex("--line-strong"),
      "editorHoverWidget.background": cssVarToHex("--surface"),
      "editorHoverWidget.border": cssVarToHex("--line-strong"),
      "input.background": cssVarToHex(backgroundVar),
      "input.foreground": cssVarToHex("--ink"),
    };
  }

  // Token colors: near-monochrome HCL. Block keywords in ink (bold), attribute
  // names and punctuation in muted, strings and numbers the only hues,
  // comments muted italic. Monaco wants hex without the `#`.
  function tokenRules(): monaco.editor.ITokenThemeRule[] {
    const hex = (v: string) => cssVarToHex(v).slice(1);
    return [
      { token: "", foreground: hex("--ink") },
      { token: "identifier", foreground: hex("--ink"), fontStyle: "bold" },
      { token: "type", foreground: hex("--ink"), fontStyle: "bold" },
      { token: "variable", foreground: hex("--muted") },
      { token: "delimiter", foreground: hex("--muted") },
      { token: "operator", foreground: hex("--muted") },
      { token: "string", foreground: hex("--syntax-string") },
      { token: "number", foreground: hex("--syntax-number") },
      { token: "keyword.true", foreground: hex("--syntax-number") },
      { token: "keyword.false", foreground: hex("--syntax-number") },
      { token: "keyword", foreground: hex("--ink") },
      { token: "comment", foreground: hex("--muted"), fontStyle: "italic" },
    ];
  }

  // Light and dark need their own Monaco base so widgets and scrollbars
  // follow the page.
  function themeData(
    backgroundVar: string,
  ): monaco.editor.IStandaloneThemeData {
    return {
      base:
        document.documentElement.dataset.theme === "light" ? "vs" : "vs-dark",
      inherit: true,
      rules: tokenRules(),
      colors: themeColors(backgroundVar),
    };
  }

  $effect(() => {
    // The surface is create-time (untracked, like `options`): each surface
    // gets its own Monaco theme name with its own background.
    const current = untrack(() => surface);
    // CodeEditor: `surface`, or `sunken` when recessed into a panel.
    const background = current === "base-300" ? "--sunken" : "--surface";
    const themeName =
      current === "base-300"
        ? "daisy-recessed"
        : current === "base-100"
          ? "daisy-panel"
          : "daisy";
    monaco.editor.defineTheme(themeName, themeData(background));

    const created = monaco.editor.create(editor_div, {
      value: untrack(() => value),
      language,
      lineNumbers: "off",
      roundedSelection: false,
      scrollBeyondLastLine: false,
      readOnly: untrack(() => readOnly),
      theme: themeName,
      automaticLayout: true,
      // CodeEditor: JetBrains Mono 13/20, no minimap.
      fontFamily: getComputedStyle(document.documentElement)
        .getPropertyValue("--font-mono")
        .trim(),
      fontSize: 13,
      lineHeight: 20,
      minimap: { enabled: false },
      // Untracked like `value`, and for a sharper reason: callers pass this
      // inline — `options={{ wordWrap: "on" }}` — which hands us a *new* object
      // on every render. Tracking it would tear the editor down and rebuild it
      // on every keystroke (the parent re-renders on each one, since `value` is
      // two-way bound), throwing away the cursor, the scroll position and the
      // undo stack. So options are create-time only, and `language` remains the
      // one prop that rebuilds the editor.
      ...untrack(() => options),
    });
    editor = created;

    const on_content_changed = created.onDidChangeModelContent(() => {
      value = created.getValue();
    });

    // Hover for diagnostic lines (e.g. the compiler reference doc). The
    // callback is read untracked at hover time: callers pass a fresh closure
    // every render, and tracking it would rebuild the editor per keystroke.
    const getHover = untrack(() => () => hoverForLine);
    const hover_provider = monaco.languages.registerHoverProvider(language, {
      provideHover: (_model, position) => {
        const contents = getHover()?.(position.lineNumber);
        if (contents === undefined || contents.length === 0) return undefined;
        return { contents };
      },
    });

    // Re-snapshot the theme whenever the page's theme flips: re-defining a
    // theme name updates its stored colors, and `updateOptions({ theme })`
    // repaints this editor from them — without tearing the editor down (no
    // lost cursor, scroll, or undo stack). Observed via the attribute itself
    // rather than the app's ThemeState so Storybook's theme switcher (which
    // sets `data-theme` directly) is followed the same way.
    const theme_observer = new MutationObserver(() => {
      monaco.editor.defineTheme(themeName, themeData(background));
      created.updateOptions({ theme: themeName });
    });
    theme_observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    return () => {
      theme_observer.disconnect();
      on_content_changed.dispose();
      hover_provider.dispose();
      created.dispose();
      editor = undefined;
    };
  });

  // Sync external changes to `value` (e.g. loading an example project) into
  // the editor. Changes originating from the editor itself are filtered out
  // by the equality check below, avoiding feedback loops.
  $effect(() => {
    if (editor && value !== editor.getValue()) {
      editor.setValue(value);
    }
  });

  // Reactive read-only flip (e.g. a project lock): no teardown, so the
  // cursor, the scroll position, and the undo stack survive the flip.
  $effect(() => {
    editor?.updateOptions({ readOnly });
  });

  // Reactive markers (e.g. compiler diagnostics for the open file): the
  // editor and its model stay alive, only the squiggles refresh.
  $effect(() => {
    const model = editor?.getModel();
    if (model) monaco.editor.setModelMarkers(model, "rhizome", markers);
  });
</script>

<div bind:this={editor_div} class="w-full h-full"></div>
