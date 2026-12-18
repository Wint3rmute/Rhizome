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

// Reads the project's files — `main.hcl`, `.hcl` files under `views/`,
// Markdown files under `docs/`, and direct `flows/*.hcl` children — into the
// `Source[]` shape the compiler accepts, using each file's path as its
// `filename` so diagnostics point at a real, human-meaningful path. Any other
// file (a stray `.hcl`, a nested project) is never handed to the compiler.
//
// Diagram layouts under `views/` are validated independently by
// `rhizome-core::compile`. View errors never clear the resolved model, so the
// model and canvas keep working. Flow files are loaded for `parse_flows` and
// deliberately ignored by model compilation until their diagnostics land.
//
// Doc files under `docs/` are never parsed — the compiler checks their
// presence by filename only (W018) — but they must be included so the check
// sees them.
export async function readProjectSources(fs: ProjectFs): Promise<Source[]> {
  const entries = await fs.readdir(".", { recursive: true });
  const sourcePaths = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        (isProjectSource(entry.path) || isFlowSource(entry.path)),
    )
    .map((entry) => entry.path);

  return Promise.all(
    sourcePaths.map(async (path) => ({
      filename: path,
      content: await fs.readFile(path),
    })),
  );
}

/// Mirrors `rhizome_core::is_project_source`: a path relative to the project
/// root names a project file when it is the marker at the root, an `.hcl`
/// file under `views/`, or a `.md` file under `docs/`. Kept in sync by hand —
/// the compiler is the authority, this only decides which files to hand it.
export function isProjectSource(path: string): boolean {
  const segments = path.split("/").filter((s) => s !== "" && s !== ".");
  if (segments.length === 0 || segments.includes("..")) return false;
  if (segments.length === 1) return segments[0] === PROJECT_MARKER;
  if (segments[0] === "views") return path.endsWith(".hcl");
  if (segments[0] === "docs") return path.endsWith(".md");
  return false;
}

/**
 * Browser-only Flow discovery for task 0008.1. Direct `flows/*.hcl` children
 * are loaded for `parse_flows`; core compilation deliberately ignores them
 * until Flow diagnostics are implemented. This stays separate from
 * `isProjectSource`, which mirrors the existing CLI/LSP/server/book contract.
 */
export function isFlowSource(path: string): boolean {
  if (path.startsWith("/")) return false;
  const segments = path.split("/").filter((s) => s !== "" && s !== ".");
  return (
    segments.length === 2 &&
    segments[0] === "flows" &&
    !segments.includes("..") &&
    path.endsWith(".hcl")
  );
}
