import type { ScriptRun } from "rhizome";
import { failedRun } from "./failedRun";
import type { ScriptAnswer, ScriptJob } from "./scriptWorker";
import ScriptWorker from "./scriptWorker?worker";

/** How long the scripts of one call may take, altogether. The engine counts a
 * script's steps and stops it long before, unless its steps are slow. Like
 * `LIMITS` in `crates/rhizome-core/src/script/mod.rs`. */
export const MAX_SCRIPT_MS = 30_000;

/** Until when scripts may run: known once the engine is there. */
interface Deadline {
  at: number | null;
}

/**
 * Runs the scripts of `job` in a worker, until `signal` stops them. Each has a
 * result, whatever it does to the engine, apart from those that had to wait
 * until the time was up.
 */
export async function runInWorker(
  job: ScriptJob,
  signal: AbortSignal,
): Promise<ScriptRun[]> {
  const { paths } = job;
  const runs: ScriptRun[] = [];
  const deadline: Deadline = { at: null };
  while (runs.length < paths.length && Date.now() < (deadline.at ?? Infinity)) {
    const rest = { ...job, paths: paths.slice(runs.length) };
    runs.push(...(await runInOneWorker(rest, deadline, signal)));
  }
  return runs;
}

/** The runs until the time was up or a script broke the engine, that script's
 * included. */
async function runInOneWorker(
  job: ScriptJob,
  deadline: Deadline,
  signal: AbortSignal,
): Promise<ScriptRun[]> {
  signal.throwIfAborted();
  const worker = new ScriptWorker();
  const runs: ScriptRun[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const startTimer = (): void => {
        deadline.at ??= Date.now() + MAX_SCRIPT_MS;
        timer = setTimeout(() => {
          const seconds = String(MAX_SCRIPT_MS / 1000);
          const message = `the script was stopped because the time limit of ${seconds} seconds was reached`;
          runs.push(failedRun(job.paths[runs.length] ?? "", message));
          resolve();
        }, deadline.at - Date.now());
      };
      signal.addEventListener("abort", () => {
        reject(signal.reason as Error);
      });
      worker.onmessage = ({ data }: MessageEvent<ScriptAnswer>) => {
        if (data.kind === "failure") {
          reject(new Error(data.message));
          return;
        }
        if (data.kind === "ready") {
          startTimer();
          return;
        }
        runs.push(data.run);
        if (data.crashed || runs.length === job.paths.length) resolve();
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
