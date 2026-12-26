// Has Monaco complete and check project scripts: JavaScript with the script
// API (`crates/rhizome-core/src/script/api.d.ts`) and without the browser's.
import { typescript, Uri } from "monaco-editor";
import { script_api_types } from "rhizome";
import type { Source } from "../vfs/compile";

let ready = false;

/** Call before an editor opens a script, once the compiler is loaded. */
export function setUpScriptEditing(): void {
  if (ready) return;
  ready = true;
  const { javascriptDefaults, ScriptTarget, ModuleKind } = typescript;
  javascriptDefaults.setCompilerOptions({
    target: ScriptTarget.ESNext,
    module: ModuleKind.ESNext,
    // Scripts are modules, with or without an `import`: they can `await`.
    moduleDetection: 3,
    lib: ["esnext"],
    allowJs: true,
    checkJs: true,
    allowNonTsExtensions: true,
  });
  // No hints on every parameter without a type: scripts are plain JavaScript.
  javascriptDefaults.setDiagnosticsOptions({ noSuggestionDiagnostics: true });
  setScriptModules([]);
}

/** Tells the editor what the project's scripts can import. */
export function setScriptModules(files: Source[]): void {
  typescript.javascriptDefaults.setExtraLibs([
    { filePath: "rhizome-script-api.d.ts", content: script_api_types() },
    ...files.map(({ filename, content }) => ({
      // As TypeScript spells it when it follows an import from an open file.
      filePath: Uri.file(filename).toString(true),
      content,
    })),
  ]);
}
