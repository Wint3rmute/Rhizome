import { projectParams, projectSlugOf } from "../vfs/projectId";
import { goto } from "$app/navigation";
import { resolve } from "$app/paths";
import {
  createProjectWithFiles,
  createProjectWithMainFile,
  projectStore,
  refreshCurrentProject,
} from "../ProjectState.svelte";
import { pendTourStart } from "../tour/tourRequest.svelte";
import { toastState } from "../ToastState.svelte";
import { projectLock } from "../collab/projectLock.svelte";
import { dialogState } from "../DialogState.svelte";
import {
  type ExampleProject,
  get_empty_project,
} from "../rhizome_wasm_wrapper";
import type { CreateProjectOptions } from "../vfs/store";
import type { Project } from "../vfs/types";
import { openProjectFs } from "../vfs/fs";
import type { RejectedDraft } from "../vfs/serverStore";
import { projectArchiveEntries } from "../vfs/export";
import { type ImportedProject, readProjectArchive } from "../vfs/import";
import { createZip } from "../vfs/zip";
import { downloadBytes } from "../download";
import { currentInstance } from "../instance";
import { getAccount, hasAccounts } from "../account/accountState.svelte";
import { creationNamespaces } from "../account/creationNamespaces";
import { SharingClient } from "../account/sharing";

// Project creation shared by the landing page and the projects list: both
// offer "New project" and an example picker, and both must arm the first-run
// tour the same way.

/** Projects, most recently touched first. */
export async function listProjectsByRecency(): Promise<Project[]> {
  const loaded = await projectStore.listProjects();
  // The store bumps a project's updatedAt on every node mutation (see
  // vfs/operations.ts), so this surfaces whatever was last worked on.
  return loaded.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function openProject(project: Project): Promise<void> {
  await goto(
    resolve(
      "/projects/[namespace]/[project]/overview",
      projectParams(project.id),
    ),
  );
}

// Runs a project change that the store may refuse (a slug that is taken, or an
// unusable address) and turns the refusal into a toast the user can act on.
// Returns the project as it now stands, or null when the action was refused —
// so a caller can skip the navigation that would have followed.
export async function tryProjectChange(
  action: () => Promise<Project>,
): Promise<Project | null> {
  try {
    return await action();
  } catch (error) {
    toastState.show(
      error instanceof Error ? error.message : String(error),
      "error",
    );
    return null;
  }
}

interface NewProjectRequest {
  name: string;
  options: CreateProjectOptions;
}

// In database mode, also asks for the namespace (the account's own first, then
// any groups it owns) and for who may see the project.
async function promptNewProject(options: {
  title: string;
  initial: string;
  confirmLabel?: string;
}): Promise<NewProjectRequest | null> {
  let choices: { value: string; label: string }[] = [];
  const account = hasAccounts() ? getAccount() : null;
  if (account !== null) {
    const groups = await new SharingClient().groups().catch(() => []);
    choices = creationNamespaces(account, groups).map((namespace) => ({
      value: namespace.handle,
      label: namespace.label,
    }));
  }
  const answer = await dialogState.promptChoice({
    ...options,
    label: "Project name",
    confirmLabel: options.confirmLabel ?? "Create project",
    choiceLabel: "Namespace",
    choices,
    ...(hasAccounts() && { initialVisibility: "internal" }),
  });
  if (answer === null) return null;
  return {
    name: answer.text,
    options: {
      ...(choices.length > 0 && { namespace: answer.choice }),
      visibility: answer.visibility,
    },
  };
}

// Shared tail of both creations: the first project ever arms the guided tour
// to open on arrival, then the new project opens.
async function createAndOpen(
  request: NewProjectRequest | null,
  create: (name: string, options: CreateProjectOptions) => Promise<Project>,
): Promise<boolean> {
  if (!request?.name) return false;
  const firstEver = (await projectStore.listProjects()).length === 0;
  // A project's address is the slug of its name, so a name whose slug is
  // taken (or unusable) is refused by the store — report it and stay here
  // rather than navigating to a project that doesn't exist.
  const project = await tryProjectChange(() =>
    create(request.name, request.options),
  );
  if (!project) return false;
  if (firstEver) pendTourStart();
  await openProject(project);
  return true;
}

/**
 * Saves edits that lost their project as a new one, asking for its name, and
 * opens it. False when that was cancelled or refused.
 */
export async function saveRejectedDraft(
  draft: RejectedDraft,
): Promise<boolean> {
  const request = await promptNewProject({
    title: "Save your edits as a new project",
    initial: `${draft.project.name} (my edits)`,
  });
  return createAndOpen(request, (name, options) =>
    createProjectWithFiles(name, draft.files, options),
  );
}

export async function createEmptyProject(): Promise<void> {
  const request = await promptNewProject({
    title: "New project",
    initial: "Untitled project",
  });
  await createAndOpen(request, (name, options) =>
    createProjectWithMainFile(name, get_empty_project().main_content, options),
  );
}

export async function createExampleProject(
  example: ExampleProject,
): Promise<void> {
  const request = await promptNewProject({
    title: "New project from example",
    initial: example.name,
  });
  await createAndOpen(request, (name, options) =>
    createProjectWithFiles(name, example.files, options),
  );
}

// Downloads every file of the project as `<slug>.zip`, holding one `<slug>/`
// folder: unpacked into the repository's `examples/`, it lands as
// `examples/<slug>/`, which is where folder mode serves it from.
export async function exportProject(projectId: string): Promise<void> {
  try {
    const slug = projectSlugOf(projectId);
    const fs = openProjectFs(projectStore, projectId);
    const zip = createZip(await projectArchiveEntries(fs, slug));
    downloadBytes(zip, `${slug}.zip`, "application/zip");
  } catch (error) {
    toastState.show(
      `Export failed: ${error instanceof Error ? error.message : String(error)}`,
      "error",
    );
  }
}

/** Reads a project zip, asks for its name and namespace, and opens it. */
export async function importProjectFromZip(file: File): Promise<void> {
  let archive: ImportedProject;
  try {
    archive = await readProjectArchive(
      new Uint8Array(await file.arrayBuffer()),
      file.name.replace(/\.zip$/i, ""),
    );
  } catch (error) {
    toastState.show(
      `Import failed: ${error instanceof Error ? error.message : String(error)}`,
      "error",
    );
    return;
  }
  const request = await promptNewProject({
    title: "Import project",
    initial: archive.name,
    confirmLabel: "Import project",
  });
  await createAndOpen(request, (name, options) =>
    createProjectWithFiles(name, archive.files, options),
  );
}

/**
 * Asks for a new name and renames `project`. Renaming re-derives the
 * address, so it can collide exactly like a create does, and the project
 * keeps its old address when it does.
 */
export async function promptRenameProject(project: Project): Promise<void> {
  const name = await dialogState.prompt({
    title: "Rename project",
    label: "New name",
    initial: project.name,
    confirmLabel: "Rename",
  });
  if (!name || name === project.name) return;
  projectLock.noteOwnMove(project.id);
  const renamed = await tryProjectChange(() =>
    projectStore.renameProject(project.id, name),
  );
  if (!renamed) {
    projectLock.noteOwnMove(null);
    return;
  }
  if (renamed.id === project.id) {
    // The page stays, so what others do to the project next is news again.
    projectLock.noteOwnMove(null);
    await refreshCurrentProject();
  } else {
    await goto(
      resolve(
        "/projects/[namespace]/[project]/overview",
        projectParams(renamed.id),
      ),
      { replace: true },
    );
  }
}

/**
 * Asks before deleting `project`, then deletes it: to the trash in database
 * mode, for good elsewhere.
 */
export async function confirmDeleteProject(project: Project): Promise<void> {
  const hasTrash = currentInstance()?.mode === "database";
  const confirmed = await dialogState.confirm({
    title: "Delete project",
    message: hasTrash
      ? `Move "${project.name}" to the trash? You can restore it from there.`
      : `Delete "${project.name}"? This can't be undone.`,
    confirmLabel: "Delete project",
    danger: true,
  });
  if (!confirmed) return;
  projectLock.noteOwnMove(project.id);
  try {
    await projectStore.deleteProject(project.id);
  } catch (error) {
    projectLock.noteOwnMove(null);
    toastState.show(
      error instanceof Error ? error.message : String(error),
      "error",
    );
    return;
  }
  await goto(resolve("/projects"), { replace: true });
}
