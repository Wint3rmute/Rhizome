import type { ScriptRun } from "rhizome";

/** The result of a script that did not get to give one. */
export function failedRun(path: string, message: string): ScriptRun {
  return {
    passed: false,
    problems: [
      { level: "error", message, element: null, file: path, line: null },
    ],
    log: [],
    files: [],
  };
}

/**
 * What to say about a script that broke the engine: `error` came out of the
 * WebAssembly module, not out of the script.
 *
 * The usual one is the browser's stack running out before the engine's own
 * limit on nested calls is reached. Browsers word that differently, so it reads
 * as the engine says it.
 */
export function problemOfCrash(error: unknown): string {
  const text = String(error);
  return /call stack|recursion/i.test(text)
    ? "RangeError: Maximum call stack size exceeded"
    : `the script broke the script engine: ${text}`;
}
