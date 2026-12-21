// Monaco themes drawn from the live design tokens, shared by the code
// editor (./MonacoEditor.svelte) and the diff editor
// (./MonacoDiffEditor.svelte), so both look like the page around them.
import type * as monaco from "monaco-editor";
import { cssVarToHex } from "../css_var_to_hex";

// One theme per surface, snapshotted from the live design tokens so the
// editor matches the page around it (the CodeEditor README's table). The
// snapshot is a function, not a one-off: the tokens change under us
// whenever `<html data-theme>` changes (a user theme toggle, the OS
// preference flipping under "auto", Storybook's theme switcher), and
// Monaco never re-reads them on its own — without re-snapshotting, the
// editor keeps the theme it mounted with while the page around it moves on.
export function themeColors(backgroundVar: string): monaco.editor.IColors {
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
//
// Markdown tokens carry a `.md` suffix, so their rules below leave HCL alone.
// Bold and italic come from Monaco's base theme.
export function tokenRules(): monaco.editor.ITokenThemeRule[] {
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
    // Headings. The tokenizer gives list markers the same name.
    { token: "keyword.md", foreground: hex("--ink"), fontStyle: "bold" },
    { token: "keyword.table", foreground: hex("--muted") },
    {
      token: "keyword.table.header",
      foreground: hex("--ink"),
      fontStyle: "bold",
    },
    { token: "meta.separator.md", foreground: hex("--muted") },
    // Inline code, and fenced blocks that name no language.
    { token: "variable.md", foreground: hex("--syntax-string") },
    { token: "variable.source.md", foreground: hex("--syntax-string") },
    { token: "string.link.md", foreground: hex("--accent") },
  ];
}

// Light and dark need their own Monaco base so widgets and scrollbars
// follow the page.
export function themeData(
  backgroundVar: string,
): monaco.editor.IStandaloneThemeData {
  return {
    base: document.documentElement.dataset.theme === "light" ? "vs" : "vs-dark",
    inherit: true,
    rules: tokenRules(),
    colors: themeColors(backgroundVar),
  };
}

/** Where an editor sits: its Monaco theme name and background token. */
export function surfaceTheme(surface: "base-100" | "base-200" | "base-300"): {
  themeName: string;
  background: string;
} {
  // CodeEditor: `surface`, or `sunken` when recessed into a panel.
  return {
    themeName:
      surface === "base-300"
        ? "daisy-recessed"
        : surface === "base-100"
          ? "daisy-panel"
          : "daisy",
    background: surface === "base-300" ? "--sunken" : "--surface",
  };
}
