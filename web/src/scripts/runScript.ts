import type { ScriptRun } from "rhizome";
import type { Source } from "../vfs/compile";
import type { ScriptAnswer, ScriptJob } from "./scriptWorker";
import ScriptWorker from "./scriptWorker?worker";

/** Runs the script `path` of `sources` in a worker, until `signal` stops it. */
export async function runInWorker(
  sources: Source[],
  path: string,
  signal: AbortSignal,
): Promise<ScriptRun> {
  signal.throwIfAborted();
  const worker = new ScriptWorker();
  try {
    const answer = await new Promise<ScriptAnswer>((resolve, reject) => {
      signal.addEventListener("abort", () => {
        reject(signal.reason as Error);
      });
      worker.onmessage = ({ data }: MessageEvent<ScriptAnswer>) => {
        resolve(data);
      };
      worker.onerror = (event) => {
        reject(new Error(event.message || "The script engine did not start"));
      };
      worker.postMessage({ sources, path } satisfies ScriptJob);
    });
    if ("failure" in answer) throw new Error(answer.failure);
    return answer.run;
  } finally {
    worker.terminate();
  }
}
