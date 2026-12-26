import * as fs from "node:fs/promises";
import * as path from "node:path";
import init, {
  get_example_projects,
  run_script,
  script_api_types,
} from "rhizome";
import type { ScriptRun } from "rhizome";
import ts from "typescript";
import { beforeAll, expect, it, vi } from "vitest";

// `api.d.ts` says what scripts can use. The compiler checks the example
// scripts against it, and its interfaces against the objects scripts get.

const API = "/api.d.ts";

// Each test runs the whole TypeScript compiler. Beside the browser tests on a
// CI machine that can take longer than Vitest's default of 5 seconds.
vi.setConfig({ testTimeout: 30_000 });

beforeAll(async () => {
  const wasm = path.resolve(
    __dirname,
    "../../../crates/rhizome-wasm/pkg/rhizome_wasm_bg.wasm",
  );
  await init({ module_or_path: await fs.readFile(wasm) });
});

const drone = (): { filename: string; content: string }[] =>
  (
    get_example_projects() as {
      id: string;
      files: { path: string; content: string }[];
    }[]
  )
    .filter(({ id }) => id === "drone")
    .flatMap(({ files }) =>
      files.map(({ path: filename, content }) => ({ filename, content })),
    );

/** Compiles `files` and the script API, as the Code page's editor does. */
function compile(files: Map<string, string>): ts.Program {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleDetection: ts.ModuleDetectionKind.Force,
    lib: ["lib.esnext.d.ts"],
    types: [],
    allowJs: true,
    checkJs: true,
    noEmit: true,
    strict: false,
  };
  const all = new Map([...files, [API, script_api_types()]]);
  const host = ts.createCompilerHost(options);
  return ts.createProgram([...all.keys()], options, {
    ...host,
    fileExists: (name) => all.has(name) || host.fileExists(name),
    directoryExists: () => true,
    getSourceFile(name, version) {
      const text = all.get(name);
      return text === undefined
        ? host.getSourceFile(name, version)
        : ts.createSourceFile(name, text, version);
    },
  });
}

it("type-checks the example scripts", () => {
  const scripts = drone()
    .filter(({ filename }) => filename.startsWith("scripts/"))
    .map(({ filename, content }) => [`/${filename}`, content] as const);
  expect(scripts.length).toBeGreaterThan(0);
  const problems = ts
    .getPreEmitDiagnostics(compile(new Map(scripts)))
    .map(({ file, messageText }) => [
      file?.fileName,
      ts.flattenDiagnosticMessageText(messageText, "\n"),
    ]);
  expect(problems).toEqual([]);
});

it("declares what the objects of a script hold", () => {
  const samples = `({
    Project: project,
    System: project.systems[0],
    Component: project.instances[0],
    Port: project.instances.find((i) => i.ports.length > 0).ports[0],
    Connection: project.connections[0],
    Endpoint: project.connections[0].from,
    Protocol: project.protocols[0],
    Message: project.protocols.find((p) => p.messages.length > 0).messages[0],
    Field: project.protocols.find((p) => p.messages.length > 0).messages[0]
      .fields[0],
  })`;
  const script = `const samples = ${samples};
    for (const name in samples)
      samples[name] = Object.keys(samples[name]).sort();
    output.file("keys.json", samples);`;
  const run = run_script(
    "",
    [...drone(), { filename: "scripts/keys.js", content: script }],
    "scripts/keys.js",
  ) as ScriptRun;
  expect(run.problems).toEqual([]);
  const held = JSON.parse(run.files[0]?.content ?? "") as Record<
    string,
    string[]
  >;

  const program = compile(new Map());
  const checker = program.getTypeChecker();
  const declared: Record<string, string[]> = {};
  for (const statement of program.getSourceFile(API)?.statements ?? []) {
    if (!ts.isInterfaceDeclaration(statement)) continue;
    const name = statement.name.text;
    if (name === "Common") continue;
    declared[name] = checker
      .getPropertiesOfType(checker.getTypeAtLocation(statement))
      .map((property) => property.name)
      .filter((property) => property !== "toString")
      .sort();
  }
  expect(held).toEqual(declared);
});
