// Tell Monaco how to start its editor worker. Left to itself Monaco derives
// the worker's URL from `new URL("…", import.meta.url)` inside node_modules,
// which Vite serves as an unbundled module worker whose relative imports
// (`../../../base/common/worker/webWorkerBootstrap.js`) Firefox cannot
// resolve, so the Code page raised an unhandled rejection (Sentry RHIZOME-H).
// The `?worker` import makes Vite bundle the worker into a single file.
import EditorWorker from "monaco-editor/editor/editor.worker?worker";

self.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};
