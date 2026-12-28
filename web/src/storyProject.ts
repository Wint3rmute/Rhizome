import init from "rhizome";
import { expect, waitFor } from "storybook/test";
import { createProjectWithFiles, projectStore } from "./ProjectState.svelte";
import { openProjectFs } from "./vfs/fs";
import { localProjectId } from "./vfs/projectId";
import { projectSlug } from "./vfs/slug";
import { modelingPanes } from "./routes/projects/[namespace]/[project]/modeling/panes";

/**
 * A project for a story of a whole page. The page saves into it, so `seed`
 * (a story loader) writes it from scratch.
 */
export function storyProject(name: string, files: Record<string, string>) {
  const id = localProjectId(projectSlug(name));
  const read = (path = "main.hcl") =>
    openProjectFs(projectStore, id).readFile(path);
  return {
    id,
    read,
    async seed(): Promise<void> {
      await init();
      modelingPanes.forget();
      const projects = await projectStore.listProjects();
      if (projects.some((project) => project.id === id))
        await projectStore.deleteProject(id);
      await createProjectWithFiles(
        name,
        Object.entries(files).map(([path, content]) => ({ path, content })),
      );
    },
    /** Waits until a file matches, since the page saves a moment later. */
    async saves(text: string | RegExp, path?: string): Promise<void> {
      await waitFor(async () => expect(await read(path)).toMatch(text));
    },
  };
}
