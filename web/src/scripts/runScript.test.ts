import type { ScriptRun } from "rhizome";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failedRun, problemOfCrash } from "./failedRun";
import { MAX_SCRIPT_MS, runInWorker } from "./runScript";
import type { ScriptAnswer, ScriptJob } from "./scriptWorker";

/** Stands in for the workers. `behave` decides what each one does with a job. */
const workers = vi.hoisted(() => ({
  behave: undefined as
    ((job: ScriptJob, say: (answer: ScriptAnswer) => void) => void) | undefined,
  started: 0,
  ended: 0,
}));

vi.mock("./scriptWorker?worker", () => ({
  default: class {
    onmessage?: (event: { data: ScriptAnswer }) => void;
    constructor() {
      workers.started += 1;
    }
    postMessage(job: ScriptJob): void {
      workers.behave?.(job, (data) => this.onmessage?.({ data }));
    }
    terminate(): void {
      workers.ended += 1;
    }
  },
}));

const passed: ScriptRun = { passed: true, problems: [], log: [], files: [] };
const run = (paths: string[], signal = new AbortController().signal) =>
  runInWorker([], paths, signal);

beforeEach(() => {
  vi.useFakeTimers();
  workers.started = 0;
  workers.ended = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("runInWorker", () => {
  it("runs all scripts in one worker", async () => {
    workers.behave = ({ paths }, say) => {
      say({ kind: "ready" });
      paths.forEach(() => {
        say({ kind: "run", run: passed, crashed: false });
      });
    };
    expect(await run(["a.js", "b.js"])).toEqual([passed, passed]);
    expect(workers).toMatchObject({ started: 1, ended: 1 });
  });

  it("goes on in a new worker after a script broke the engine", async () => {
    const crash = failedRun("a.js", "broken");
    workers.behave = ({ paths }, say) => {
      say({ kind: "ready" });
      const crashed = paths[0] === "a.js";
      say({ kind: "run", run: crashed ? crash : passed, crashed });
    };
    expect(await run(["a.js", "b.js"])).toEqual([crash, passed]);
    expect(workers).toMatchObject({ started: 2, ended: 2 });
  });

  it("fails a script that takes too long, and runs the next one", async () => {
    workers.behave = ({ paths }, say) => {
      say({ kind: "ready" });
      if (paths[0] !== "a.js")
        say({ kind: "run", run: passed, crashed: false });
    };
    const runs = run(["a.js", "b.js"]);
    await vi.advanceTimersByTimeAsync(MAX_SCRIPT_MS);
    expect(await runs).toEqual([
      failedRun(
        "a.js",
        "the script was stopped because it took longer than 30 seconds",
      ),
      passed,
    ]);
  });

  it("does not count the time the engine takes to load", async () => {
    workers.behave = (_, say) => {
      setTimeout(() => {
        say({ kind: "ready" });
        say({ kind: "run", run: passed, crashed: false });
      }, 2 * MAX_SCRIPT_MS);
    };
    const runs = run(["a.js"]);
    await vi.advanceTimersByTimeAsync(2 * MAX_SCRIPT_MS);
    expect(await runs).toEqual([passed]);
  });

  it("rejects when it is stopped or the engine does not load", async () => {
    const abort = new AbortController();
    workers.behave = undefined;
    const stopped = run(["a.js"], abort.signal);
    abort.abort(new Error("stopped"));
    await expect(stopped).rejects.toThrow("stopped");

    workers.behave = (_, say) => {
      say({ kind: "failure", message: "no engine" });
    };
    await expect(run(["a.js"])).rejects.toThrow("no engine");
    expect(workers).toMatchObject({ started: 2, ended: 2 });
  });
});

it("words a crash the same in every browser", () => {
  const overflow = "RangeError: Maximum call stack size exceeded";
  for (const error of [
    new RangeError("Maximum call stack size exceeded"), // Chrome
    new RangeError("Maximum call stack size exceeded."), // Safari
    new Error("too much recursion"), // Firefox
  ])
    expect(problemOfCrash(error)).toBe(overflow);
  expect(problemOfCrash(new WebAssembly.RuntimeError("unreachable"))).toBe(
    "the script broke the script engine: RuntimeError: unreachable",
  );
});
