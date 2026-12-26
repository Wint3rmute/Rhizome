// Has Monaco complete and check project scripts: JavaScript with the script
// API (`crates/rhizome-core/src/script/api.d.ts`) and without the browser's.
import { typescript } from "monaco-editor";
import { script_api_types } from "rhizome";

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
  javascriptDefaults.addExtraLib(script_api_types(), "rhizome-script-api.d.ts");
}
