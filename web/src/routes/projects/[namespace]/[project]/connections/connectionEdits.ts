import {
  applyModelMutation,
  type ModelMutationOp,
} from "../../../../../history/applyMutation";
import {
  fileTransaction,
  projectHistory,
  type FileChange,
} from "../../../../../history/projectHistory";
import {
  handleLockLost,
  projectLock,
} from "../../../../../collab/projectLock.svelte";
import { isLockRefusal } from "../../../../../vfs/vfsStore";
import { PROJECT_MARKER } from "../../../../../vfs/compile";
import { toastState } from "../../../../../ToastState.svelte";
import type { ProjectModel } from "../../../../../ProjectModel.svelte";
import type { ConnectionRef } from "../../../../../actionLog";
import { followRenames, followedChanges } from "../modeling/renames";

export class ConnectionRename {
  constructor(
    readonly before: ConnectionRef,
    readonly after: ConnectionRef,
  ) {}

  static from(op: ModelMutationOp) {
    if (op.kind !== "rename_connection") return undefined;
    return new ConnectionRename(
      { scopePath: op.scopePath, label: op.label },
      { scopePath: op.scopePath, label: op.newLabel },
    );
  }
}

export async function editConnection(
  id: string,
  project: ProjectModel,
  op: ModelMutationOp | "undo" | "redo",
  follow: (rename: ConnectionRename) => void,
) {
  const fs = project.fs;
  if (!fs || projectLock.readonly) return false;
  const history = projectHistory(id);
  try {
    let rename: ConnectionRename | undefined;
    if (typeof op === "string") {
      const undo = op === "undo";
      const info = (undo ? history.peekUndo() : history.peekRedo())?.info;
      if (!(await history[op]())) return false;
      if (info instanceof ConnectionRename)
        rename = undo ? new ConnectionRename(info.after, info.before) : info;
    } else {
      rename = ConnectionRename.from(op);
      const applied = await history.execute(
        fileTransaction({
          fs,
          label: op.kind.replaceAll("_", " "),
          info: rename,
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
            // No view is open for editing here. Follow the rename in every view and flow.
            if (result.renames?.length)
              files.push(
                ...(await followedChanges(
                  fs,
                  await followRenames(fs, result.renames, null),
                )),
              );
            return files;
          },
        }),
      );
      if (!applied) return false;
    }
    if (rename) follow(rename);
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
