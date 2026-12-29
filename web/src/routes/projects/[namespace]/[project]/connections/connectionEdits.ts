import type { ModelMutationOp } from "../../../../../history/applyMutation";
import { editModel } from "../../../../../history/editModel";
import type { ProjectModel } from "../../../../../ProjectModel.svelte";
import type { ConnectionRef } from "../../../../../actionLog";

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

export function editConnection(
  id: string,
  project: ProjectModel,
  op: ModelMutationOp | "undo" | "redo",
  follow: (rename: ConnectionRename) => void,
) {
  return editModel(id, project, op, {
    info: typeof op === "string" ? undefined : ConnectionRename.from(op),
    beforeReload(info) {
      if (info instanceof ConnectionRename)
        follow(
          op === "undo" ? new ConnectionRename(info.after, info.before) : info,
        );
    },
  });
}
