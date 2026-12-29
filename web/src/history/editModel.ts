import { applyModelMutation, type ModelMutationOp } from "./applyMutation";
import {
  fileTransaction,
  projectHistory,
  type FileChange,
} from "./projectHistory";
import { handleLockLost, projectLock } from "../collab/projectLock.svelte";
import { isLockRefusal } from "../vfs/vfsStore";
import { PROJECT_MARKER } from "../vfs/compile";
import { toastState } from "../ToastState.svelte";
import type { ProjectModel } from "../ProjectModel.svelte";
import {
  followedChanges,
  followRenames,
} from "../routes/projects/[namespace]/[project]/modeling/renames";

interface EditOptions {
  label?: string;
  info?: unknown;
  beforeReload?: (info: unknown) => void;
}

// For pages without an open editable diagram, all affected views, flows and
// docs follow a rename on disk as part of the same undo step as main.hcl.
export async function editModel(
  id: string,
  project: ProjectModel,
  op: ModelMutationOp | "undo" | "redo",
  options: EditOptions = {},
): Promise<boolean> {
  const fs = project.fs;
  if (!fs || projectLock.readonly) return false;
  const history = projectHistory(id);
  try {
    let info = options.info;
    if (typeof op === "string") {
      const entry = op === "undo" ? history.peekUndo() : history.peekRedo();
      info = entry?.info;
      if (!(await history[op]())) return false;
    } else {
      const applied = await history.execute(
        fileTransaction({
          fs,
          label: options.label ?? op.kind.replaceAll("_", " "),
          info,
          run: async () => {
            const path = PROJECT_MARKER;
            const before = await fs.readFile(path);
            const result = await applyModelMutation(fs, path, before, op);
            if (result.locked) {
              await handleLockLost(() => project.reload());
              return null;
            }
            if (!result.applied) {
              toastState.show(
                `Change refused: ${result.refusal ?? "the model would become invalid"}`,
                "error",
              );
              return null;
            }
            const files: FileChange[] = [
              { path, before, after: await fs.readFile(path) },
            ];
            if (result.renames?.length) {
              const followed = await followRenames(fs, result.renames, null);
              files.push(...(await followedChanges(fs, followed)));
            }
            return files;
          },
        }),
      );
      if (!applied) return false;
    }
    options.beforeReload?.(info);
    await project.reload();
    return true;
  } catch (error) {
    if (isLockRefusal(error)) {
      history.clear();
      await handleLockLost(() => project.reload());
    } else toastState.show(String(error), "error");
    return false;
  }
}
