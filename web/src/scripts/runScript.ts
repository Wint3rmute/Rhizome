import type { ScriptRun } from "rhizome";
import type { Source } from "../vfs/compile";
import { failedRun } from "./failedRun";
import type { ScriptAnswer, ScriptJob } from "./scriptWorker";
import ScriptWorker from "./scriptWorker?worker";

/** How long one script may take. The engine counts a script's steps and stops
 * it long before, unless its steps are slow. Like `LIMITS` in
 * `crates/rhizome-core/src/script/mod.rs`. */
export const MAX_SCRIPT_MS = 30_000;

/**
 * Runs the scripts `paths` of `sources` one after the other in a worker, until
 * `signal` stops them. Each has a result, whatever it does to the engine.
 */
export async function runInWorker(
  sources: Source[],
  paths: string[],
  signal: AbortSignal,
): Promise<ScriptRun[]> {
  const runs: ScriptRun[] = [];
  while (runs.length < paths.length) {
    const rest = paths.slice(runs.length);
    runs.push(...(await runInOneWorker({ sources, paths: rest }, signal)));
  }
  return runs;
}

/** The runs until one took too long or broke the engine, that one included. */
async function runInOneWorker(
  job: ScriptJob,
  signal: AbortSignal,
): Promise<ScriptRun[]> {
  signal.throwIfAborted();
  const worker = new ScriptWorker();
  const runs: ScriptRun[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const startTimer = (): void => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const seconds = String(MAX_SCRIPT_MS / 1000);
          const message = `the script was stopped because it took longer than ${seconds} seconds`;
          runs.push(failedRun(job.paths[runs.length] ?? "", message));
          resolve();
        }, MAX_SCRIPT_MS);
      };
      signal.addEventListener("abort", () => {
        reject(signal.reason as Error);
      });
      worker.onmessage = ({ data }: MessageEvent<ScriptAnswer>) => {
        if (data.kind === "failure") {
          reject(new Error(data.message));
          return;
        }
        if (data.kind === "run") {
          runs.push(data.run);
          if (data.crashed || runs.length === job.paths.length) {
            resolve();
            return;
          }
        }
        startTimer();
      };
      worker.onerror = (event) => {
        reject(new Error(event.message || "The script engine did not start"));
      };
      worker.postMessage(job);
    });
    return runs;
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
