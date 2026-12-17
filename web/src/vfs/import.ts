// Turns an uploaded zip into the files of a new project. The archive may hold
// `main.hcl` at its root or inside one top-level folder (the shape
// `projectArchiveEntries` writes), and every path is confined to the project
// root before anything reaches the store.
import { readZip } from "./zip";

/** A project read from an archive, ready for `createProjectWithFiles`. */
export interface ImportedProject {
  /** Suggested project name: the top-level folder, or the file name. */
  name: string;
  files: { path: string; content?: string }[];
}

const MAX_ENTRIES = 5000;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

/** Reads a project archive, validating its paths and requiring `main.hcl`. */
export async function readProjectArchive(
  bytes: Uint8Array,
  fallbackName: string,
): Promise<ImportedProject> {
  const entries = await readZip(bytes, {
    maxEntries: MAX_ENTRIES,
    maxTotalBytes: MAX_TOTAL_BYTES,
  });

  const normalized = new Map<
    string,
    { isDir: boolean; bytes: Uint8Array | undefined }
  >();
  for (const entry of entries) {
    const { path, isDir } = normalizeZipPath(entry.path);
    if (path === "") continue;
    if (normalized.has(path)) {
      throw new Error(`zip contains duplicate entry "${path}"`);
    }
    const content = entry.content;
    const contentBytes =
      content === undefined
        ? undefined
        : typeof content === "string"
          ? new TextEncoder().encode(content)
          : content;
    normalized.set(path, {
      isDir: isDir || contentBytes === undefined,
      bytes: contentBytes,
    });
  }

  // Check implicit directories too, regardless of archive order.
  for (const path of normalized.keys()) {
    for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
      const parent = path.slice(0, i);
      if (normalized.get(parent)?.isDir === false) {
        throw new Error(
          `zip entry "${parent}" is a file but "${path}" needs a directory`,
        );
      }
    }
  }

  const rootMain = normalized.get("main.hcl");
  if (rootMain?.isDir === true) {
    throw new Error("main.hcl must be a file");
  }
  let root = "";
  if (rootMain === undefined) {
    const candidates = [...normalized.entries()].filter(
      ([path, entry]) => !entry.isDir && /^[^/]+\/main\.hcl$/.test(path),
    );
    const candidate = candidates[0];
    if (candidates.length !== 1 || candidate === undefined) {
      throw new Error(
        "The zip must contain main.hcl at its root or inside a single top-level folder.",
      );
    }
    const folder = candidate[0].split("/")[0];
    if (folder === undefined) {
      throw new Error(
        "The zip must contain main.hcl at its root or inside a single top-level folder.",
      );
    }
    const prefix = `${folder}/`;
    for (const path of normalized.keys()) {
      if (path !== folder && !path.startsWith(prefix)) {
        throw new Error(
          `The zip mixes files inside and outside the "${folder}" folder.`,
        );
      }
    }
    root = prefix;
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const files: { path: string; content?: string }[] = [];
  for (const [path, entry] of normalized) {
    if (root !== "" && path === root.slice(0, -1)) {
      if (!entry.isDir) {
        throw new Error(
          `zip entry "${path}" conflicts with the top-level folder`,
        );
      }
      continue;
    }
    const relative =
      root === "" ? path : path.startsWith(root) ? path.slice(root.length) : "";
    if (relative === "") continue;
    if (entry.isDir) {
      files.push({ path: relative });
      continue;
    }
    if (entry.bytes === undefined) {
      throw new Error(`zip entry "${path}" has no content`);
    }
    let content: string;
    try {
      content = decoder.decode(entry.bytes);
    } catch {
      throw new Error(`"${relative}" is not UTF-8 text`);
    }
    files.push({ path: relative, content });
  }
  if (
    !files.some(
      (file) => file.path === "main.hcl" && file.content !== undefined,
    )
  ) {
    throw new Error(
      "The zip must contain main.hcl at its root or inside a single top-level folder.",
    );
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const name = root === "" ? fallbackName.trim() : root.slice(0, -1);
  return { name: name === "" ? "Imported project" : name, files };
}

function normalizeZipPath(raw: string): { path: string; isDir: boolean } {
  const isDir = raw.endsWith("/");
  const replaced = raw.replaceAll("\\", "/");
  if (replaced.includes("\0")) {
    throw new Error("zip entry path contains a NUL byte");
  }
  if (replaced.startsWith("/") || /^[A-Za-z]:/.test(replaced)) {
    throw new Error(`zip entry "${raw}" is an absolute path`);
  }
  const segments = replaced
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".");
  if (segments.some((segment) => segment === "..")) {
    throw new Error(`zip entry "${raw}" escapes the project folder`);
  }
  return { path: segments.join("/"), isDir };
}
