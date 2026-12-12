// Turns a project's files into zip entries for "Export project": every file
// in the project, under one top-level folder named after the project, so the
// archive unpacks into `examples/<name>/` (or anywhere else) exactly as the
// CLI expects a project on disk. Folders with no files are kept too, so a
// seeded `docs/` survives the round trip.
import type { ProjectFs } from "./fs";
import type { ZipEntry } from "./zip";

export async function projectArchiveEntries(
  fs: ProjectFs,
  folder: string,
): Promise<ZipEntry[]> {
  const entries = await fs.readdir(".", { recursive: true });
  const files = entries.filter((e) => e.isFile()).map((e) => e.path);
  const emptyDirs = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.path)
    .filter((dir) => !entries.some((e) => e.path.startsWith(`${dir}/`)));

  const archive: ZipEntry[] = [
    ...(await Promise.all(
      files.map(async (path) => ({
        path: `${folder}/${path}`,
        content: await fs.readFile(path),
      })),
    )),
    ...emptyDirs.map((dir) => ({ path: `${folder}/${dir}/` })),
  ];
  // Sorted so an export is reproducible and lists like a directory would.
  return archive.toSorted((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
}
