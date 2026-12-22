// The one place that knows which files make up a rhizome project — everything
// else in ./vfs is a generic filesystem with no opinion about what a project
// even is. Built entirely on top of ProjectFs's public readdir/readFile,
// exactly like a real Node program gathering source files off a real
// directory would (mirroring rhizome-core's `is_project_source`, which the
// CLI, LSP, server and book all load through).
import type { ProjectFs } from "./fs";

// The project marker and system model file: a directory is a rhizome project
// iff it directly contains it (SPEC.md §1.1). Mirrors
// `rhizome_core::PROJECT_MARKER`.
export const PROJECT_MARKER = "main.hcl";

// A single compiled source file, matching the `{ filename, content }`
// shape rhizome-core's `compile()` — and thus `CompileResultJS.compile` /
// `compile_system` in rhizome_wasm_wrapper.ts — already accepts.
export interface Source {
  filename: string;
  content: string;
}

// Reads the project's files — `main.hcl`, `.hcl` files under `views/` and
// `flows/`, and Markdown files under `docs/` — into the `Source[]` shape the
// compiler accepts, using each file's path as its `filename` so compiler
// diagnostics point at a real, human-meaningful path instead of a synthetic
// placeholder. Any other file (a stray `.hcl`, a nested project) is not part
// of the project and is never handed to the compiler.
//
// Diagram layouts under `views/` are included: `rhizome-core::compile`
// classifies them by path and validates each one independently (E016/E006/
// W016), exactly like the CLI and book preprocessor. View errors never clear
// the resolved model, so the model and canvas keep working.
//
// Flow files under `flows/` are included so the project storage exposes them
// to the web app (which parses them with `parse_flow`). The compiler does
// not diagnose flows yet, so it ignores their sources.
//
// Doc files under `docs/` are never parsed — the compiler checks their
// presence by filename only (W018) — but they must be included so the check
// sees them.
export async function readProjectSources(fs: ProjectFs): Promise<Source[]> {
  const entries = await fs.readdir(".", { recursive: true });
  const sourcePaths = entries
    .filter((entry) => entry.isFile() && isProjectSource(entry.path))
    .map((entry) => entry.path);

  return Promise.all(
    sourcePaths.map(async (path) => ({
      filename: path,
      content: await fs.readFile(path),
    })),
  );
}

/// Whether `path` (relative to the project root) names a saved view: an
/// `.hcl` file under `views/`, at any depth.
export function isViewSource(path: string): boolean {
  return path.startsWith("views/") && path.endsWith(".hcl");
}

/// Whether `path` names a Flow file: an `.hcl` file directly under `flows/`
/// at the project root. Mirrors `rhizome_core::is_flow_source`; nested files
/// are not Flows, so they must not reach the compiler either. Flow files are parsed separately from the model/view
/// compiler passes (proposal 0008), so `ProjectModel` uses this to pick them
/// out of the discovered project sources.
export function isFlowSource(path: string): boolean {
  const segments = path.split("/").filter((s) => s !== "" && s !== ".");
  return (
    segments.length === 2 && segments[0] === "flows" && path.endsWith(".hcl")
  );
}

const FLOWS_DIR = "flows";

/// Every Flow file of the project as it is stored, sorted by path.
export async function flowSources(fs: ProjectFs): Promise<Source[]> {
  // No flows directory: no Flow.
  const entries = await fs.readdir(FLOWS_DIR).catch(() => []);
  const paths = entries
    .filter((entry) => entry.isFile())
    .map((entry) => `${FLOWS_DIR}/${entry.path}`)
    .filter(isFlowSource)
    .sort((a, b) => a.localeCompare(b));
  return Promise.all(
    paths.map(async (path) => ({
      filename: path,
      content: await fs.readFile(path),
    })),
  );
}

/// The id of the Flow in `path` (a path accepted by `isFlowSource`): its file
/// name without `.hcl`. A Flow file holds one unlabeled `flow` block, so the
/// file name is the only id a Flow has.
export function flowIdOfPath(path: string): string {
  const name = path.split("/").pop() ?? "";
  return name.replace(/\.hcl$/, "");
}

/// Mirrors `rhizome_core::is_project_source` plus the prototype `flows/`
/// discovery: a path relative to the project root names a project file when
/// it is the marker at the root, an `.hcl` file under `views/` or directly under `flows/`,
/// or a `.md` file under `docs/`. Kept in sync by hand — the compiler is the
/// authority for the model files, this only decides which files to hand it.
export function isProjectSource(path: string): boolean {
  const segments = path.split("/").filter((s) => s !== "" && s !== ".");
  if (segments.length === 0 || segments.includes("..")) return false;
  if (segments.length === 1) return segments[0] === PROJECT_MARKER;
  if (segments[0] === "views") return isViewSource(path);
  if (segments[0] === "flows") return isFlowSource(path);
  if (segments[0] === "docs") return path.endsWith(".md");
  return false;
}
