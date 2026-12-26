// The script run the Code page shows: one at a time, kept until the next one
// or until its output is closed.
import type { ScriptRun } from "rhizome";

/** A run, from its start on. */
export interface Run {
  /** The script. */
  path: string;
  /** What it came to, once it ended. */
  result: ScriptRun | null;
  /** Why there is no result: it was stopped, or could not run at all. */
  failure: string | null;
}

export class ScriptRunner {
  run = $state.raw<Run | null>(null);
  running = $derived(this.run?.result === null && this.run.failure === null);
  private abort: AbortController | null = null;

  /** Runs `path` with `execute`, in place of a run that is still going. */
  async start(
    path: string,
    execute: (signal: AbortSignal) => Promise<ScriptRun>,
  ): Promise<void> {
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    const run: Run = { path, result: null, failure: null };
    this.run = run;
    try {
      const result = await execute(abort.signal);
      if (this.abort === abort) this.run = { ...run, result };
    } catch (error) {
      if (this.abort !== abort) return;
      const failure = abort.signal.aborted
        ? "You stopped the script."
        : error instanceof Error
          ? error.message
          : String(error);
      this.run = { ...run, failure };
    }
  }

  /** Stops the run. Its output says so. */
  stop(): void {
    this.abort?.abort();
  }

  /** Stops the run, if it is still going, and forgets it. */
  close(): void {
    this.abort?.abort();
    this.abort = null;
    this.run = null;
  }
}
