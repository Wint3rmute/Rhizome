// Runs project scripts in their own thread, with their own instance of the
// compiler: the page stays responsive, a script that takes too long can be
// stopped by ending the worker, and nothing it does to the engine outlives it.
import init, { run_script, run_validator, type ScriptRun } from "rhizome";
import type { Source } from "../vfs/compile";
import { failedRun, problemOfCrash } from "./failedRun";

/** What the page sends: scripts and the project they run on. */
export interface ScriptJob {
  /** What the project is called unless its `project` block gives it a name. */
  name: string;
  sources: Source[];
  /** The scripts to run, one after the other. */
  paths: string[];
  /** Whether they run as validators. Their runs only have what the compiler
   * warns about, not all that they report. */
  validators: boolean;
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
  { name, sources, paths, validators }: ScriptJob,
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
  const runOne = validators ? run_validator : run_script;
  for (const path of paths) {
    try {
      const run = runOne(name, sources, path) as ScriptRun;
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
