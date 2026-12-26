// Runs one project script in its own thread, with its own instance of the
// compiler: the page stays responsive, a script that takes too long can be
// stopped by ending the worker, and nothing it does to the engine outlives it.
import init, { run_script, type ScriptRun } from "rhizome";
import type { Source } from "../vfs/compile";

/** What the page sends: a script and the project it runs on. */
export interface ScriptJob {
  sources: Source[];
  path: string;
}

/** What the worker answers, once. */
export type ScriptAnswer = { run: ScriptRun } | { failure: string };

async function answer({ sources, path }: ScriptJob): Promise<ScriptAnswer> {
  try {
    await init();
    return { run: run_script(sources, path) as ScriptRun };
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }
}

self.onmessage = async ({ data }: MessageEvent<ScriptJob>) => {
  self.postMessage(await answer(data));
};
