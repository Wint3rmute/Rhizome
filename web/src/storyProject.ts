import init from "rhizome";
import { expect, spyOn, waitFor } from "storybook/test";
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
    /** Records the texts the page writes over existing files, in order;
     * `stop` ends the recording. */
    writes() {
      const spy = spyOn(projectStore, "updateFileContent");
      return {
        texts: (): string[] =>
          spy.mock.calls.flatMap(([project, , text]) =>
            project === id ? [text] : [],
          ),
        stop: () => {
          spy.mockRestore();
        },
      };
    },
    /** Waits until a file matches, since the page saves a moment later. */
    async saves(text: string | RegExp, path?: string): Promise<void> {
      await waitFor(async () => expect(await read(path)).toMatch(text));
    },
  };
}

/** Makes the next read of the project list fail, as when the server is
 * down; the returned function undoes it. */
export function listFailsOnce(): () => void {
  const list = spyOn(projectStore, "listProjects").mockRejectedValueOnce(
    new Error("server down"),
  );
  return () => {
    list.mockRestore();
  };
}
