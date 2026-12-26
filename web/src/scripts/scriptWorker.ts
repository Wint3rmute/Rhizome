// Runs project scripts in their own thread, with their own instance of the
// compiler: the page stays responsive, a script that takes too long can be
// stopped by ending the worker, and nothing it does to the engine outlives it.
import init, { run_script, type ScriptRun } from "rhizome";
import type { Source } from "../vfs/compile";
import { failedRun, problemOfCrash } from "./failedRun";

/** What the page sends: scripts and the project they run on. */
export interface ScriptJob {
  sources: Source[];
  paths: string[];
}

/** What the worker says: that it starts with the scripts, then what each one
 * came to, in order. */
export type ScriptAnswer =
  | { kind: "ready" }
  | {
      kind: "run";
      run: ScriptRun;
      /** The engine is broken: no more runs come from this worker. */
      crashed: boolean;
    }
  | { kind: "failure"; message: string };

async function answer(
  { sources, paths }: ScriptJob,
  say: (answer: ScriptAnswer) => void,
): Promise<void> {
  try {
    await init();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    say({ kind: "failure", message });
    return;
  }
  say({ kind: "ready" });
  for (const path of paths) {
    try {
      const run = run_script(sources, path) as ScriptRun;
      say({ kind: "run", run, crashed: false });
    } catch (error) {
      const run = failedRun(path, problemOfCrash(error));
      say({ kind: "run", run, crashed: true });
      return;
    }
  }
}

self.onmessage = async ({ data }: MessageEvent<ScriptJob>) => {
  await answer(data, (said) => {
    self.postMessage(said);
  });
};
