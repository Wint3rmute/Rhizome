import * as fs from "node:fs/promises";
import * as path from "node:path";
import init, {
  get_example_projects,
  run_script,
  type ScriptRun,
} from "rhizome";
import { beforeAll, expect, it } from "vitest";
import { isScriptSource } from "../vfs/compile";

// Scripts have the same result on every platform: these runs were recorded with
// the engine in a native binary, which `crates/rhizome-core/tests/scripts.rs`
// checks against the same file.
const CRATES = path.resolve(__dirname, "../../../crates");
const RECORDED = path.join(CRATES, "rhizome-core/tests/scripts");

beforeAll(async () => {
  const wasm = path.join(CRATES, "rhizome-wasm/pkg/rhizome_wasm_bg.wasm");
  await init({ module_or_path: await fs.readFile(wasm) });
});

it("runs every script with the recorded result", async () => {
  const recorded = JSON.parse(
    await fs.readFile(path.join(RECORDED, "runs.json"), "utf8"),
  ) as Record<string, ScriptRun>;
  const language = await fs.readFile(
    path.join(RECORDED, "language.js"),
    "utf8",
  );

  const runs: Record<string, ScriptRun> = {};
  for (const example of get_example_projects() as {
    id: string;
    files: { path: string; content: string }[];
  }[]) {
    const sources = example.files.map((file) => ({
      filename: file.path,
      content: file.content,
    }));
    if (example.id === "drone")
      sources.push({ filename: "scripts/language.js", content: language });
    for (const { filename } of sources) {
      if (!isScriptSource(filename)) continue;
      runs[`${example.id}/${filename}`] = run_script(
        example.id,
        sources,
        filename,
      ) as ScriptRun;
    }
  }
  expect(runs).toEqual(recorded);
});
