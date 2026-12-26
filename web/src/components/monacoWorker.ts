// Tell Monaco how to start its workers. Left to itself Monaco derives a
// worker's URL from `new URL("…", import.meta.url)` inside node_modules,
// which Vite serves as an unbundled module worker whose relative imports
// (`../../../base/common/worker/webWorkerBootstrap.js`) Firefox cannot
// resolve, so the Code page raised an unhandled rejection (Sentry RHIZOME-H).
// The `?worker` import makes Vite bundle the worker into a single file.
//
// The TypeScript worker is large. The browser loads it with the first project
// script someone opens (see ../scripts/monacoScripts.ts).
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker?worker";

self.MonacoEnvironment = {
  getWorker: (_id, label) =>
    label === "javascript" ? new TypeScriptWorker() : new EditorWorker(),
};
