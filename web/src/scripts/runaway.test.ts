import * as fs from "node:fs/promises";
import * as path from "node:path";
import init, { run_script, type ScriptRun } from "rhizome";
import { beforeAll, describe, expect, it } from "vitest";

// Scripts that would never end, or take the page down with them, fail with an
// error here as they do natively (`crates/rhizome-core/src/script/tests.rs`).
const CRATES = path.resolve(__dirname, "../../../crates");
const RUNAWAY = (await fs
  .readFile(
    path.join(CRATES, "rhizome-core/tests/scripts/runaway.json"),
    "utf8",
  )
  .then(JSON.parse)) as { name: string; code: string; message: string }[];

beforeAll(async () => {
  const wasm = path.join(CRATES, "rhizome-wasm/pkg/rhizome_wasm_bg.wasm");
  await init({ module_or_path: await fs.readFile(wasm) });
});

describe("a runaway script fails", () => {
  // The limit on steps takes the longest to reach: seconds on a slow machine.
  it.each(RUNAWAY)("$name", { timeout: 60_000 }, ({ code, message }) => {
    const run = run_script(
      "",
      [
        { filename: "main.hcl", content: 'project { name = "test" }' },
        { filename: "scripts/a.js", content: `console.log("ran");\n${code}` },
      ],
      "scripts/a.js",
    ) as ScriptRun;
    expect(run.passed).toBe(false);
    expect(run.problems).toEqual([
      expect.objectContaining({
        level: "error",
        message,
        file: "scripts/a.js",
      }),
    ]);
    expect(run.log[0]?.text).toBe("ran");
  });
});
