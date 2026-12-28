<script lang="ts">
  import * as monaco from "monaco-editor";
  import "./monacoWorker";
  import { untrack } from "svelte";
  import { THEME, themeData } from "./monacoTheme";

  interface Props {
    value: string;
    language?: string;
    /** Path of the file in the project, for a language that has imports. */
    path?: string | undefined;
    /** Makes the editor non-editable (reactive). */
    readOnly?: boolean;
    /** The live editor, for callers that need `focus()` or a selection. */
    editor?: monaco.editor.IStandaloneCodeEditor | undefined;
    /** Whole-line diagnostics to show as squiggles (reactive). */
    markers?: monaco.editor.IMarkerData[];
    /**
     * Hover contents for a 1-based line, or undefined for no hover.
     * Read at hover time (not tracked): a new callback every render never
     * rebuilds the editor.
     */
    hoverForLine?: (lineNumber: number) => { value: string }[] | undefined;
  }

  let {
    value = $bindable(),
    language = "plaintext",
    path = undefined,
    readOnly = false,
    editor = $bindable(undefined),
    markers = [],
    hoverForLine = undefined,
  }: Props = $props();

  let editor_div: HTMLDivElement;

  $effect(() => {
    monaco.editor.defineTheme(THEME, themeData());

    const model =
      path === undefined
        ? undefined
        : monaco.editor.createModel(
            untrack(() => value),
            language,
            monaco.Uri.file(path),
          );
    const created = monaco.editor.create(editor_div, {
      ...(model && { model }),
      value: untrack(() => value),
      language,
      roundedSelection: false,
      scrollBeyondLastLine: false,
      readOnly: untrack(() => readOnly),
      theme: THEME,
      automaticLayout: true,
      // CodeEditor: JetBrains Mono 13/20, no minimap.
      fontFamily: getComputedStyle(document.documentElement)
        .getPropertyValue("--font-mono")
        .trim(),
      fontSize: 13,
      lineHeight: 20,
      minimap: { enabled: false },
    });
    editor = created;

    const on_content_changed = created.onDidChangeModelContent(() => {
      value = created.getValue();
    });

    // Clicking a glyph-margin icon jumps the cursor there — the gutter
    // equivalent of following a diagnostic's `file:line` link.
    const mouse_listener = created.onMouseDown((event) => {
      if (
        event.target.type ===
          monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
        event.target.position
      ) {
        created.setPosition(event.target.position);
        created.revealLineNearTop(event.target.position.lineNumber);
        created.focus();
      }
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
      monaco.editor.defineTheme(THEME, themeData());
      created.updateOptions({ theme: THEME });
    });
    theme_observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    return () => {
      theme_observer.disconnect();
      on_content_changed.dispose();
      mouse_listener.dispose();
      hover_provider.dispose();
      created.dispose();
      model?.dispose();
      editor = undefined;
    };
  });

  // Sync external changes to `value` (e.g. loading an example project) into
  // the editor. Changes originating from the editor itself are filtered out
  // by the equality check below, avoiding feedback loops.
  $effect(() => {
    if (editor && value !== editor.getValue()) {
      editor.setValue(value);
      // `setValue` drops what was drawn for the markers, so it is drawn again.
      // Without this a file switch that resolves its markers before its text
      // shows neither underlines nor glyphs until the next marker change.
      applyMarkers();
    }
  });

  // Reactive read-only flip (e.g. a project lock): no teardown, so the
  // cursor, the scroll position, and the undo stack survive the flip.
  $effect(() => {
    editor?.updateOptions({ readOnly });
  });

  // Reactive markers (e.g. compiler diagnostics for the open file): the
  // editor and its model stay alive, only the squiggles refresh. The same
  // markers also drive glyph-margin icons (Monaco codicons, colored below)
  // with the hover content, and the margin lane only takes space while at
  // least one marker exists — clean files keep the full editor width.
  let glyphIds: string[] = [];
  function applyGlyphDecorations(): void {
    const model = editor?.getModel();
    if (!model) return;
    const hover = untrack(() => hoverForLine);
    glyphIds = model.deltaDecorations(
      glyphIds,
      markers.map((marker) => ({
        range: new monaco.Range(
          marker.startLineNumber,
          1,
          marker.startLineNumber,
          1,
        ),
        options: {
          glyphMarginClassName:
            marker.severity === 8
              ? "codicon codicon-error rhizome-glyph-error"
              : "codicon codicon-warning rhizome-glyph-warning",
          glyphMarginHoverMessage: hover?.(marker.startLineNumber) ?? {
            value: marker.message,
          },
        },
      })),
    );
  }
  function applyMarkers(): void {
    const model = editor?.getModel();
    if (!model) return;
    monaco.editor.setModelMarkers(model, "rhizome", markers);
    editor?.updateOptions({ glyphMargin: markers.length > 0 });
    applyGlyphDecorations();
  }
  $effect(applyMarkers);
</script>

<div bind:this={editor_div} class="w-full h-full"></div>
