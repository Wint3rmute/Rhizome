// Storage-agnostic, *id-based* interface for the frontend's virtual
// filesystem — the "inode layer". This is an internal implementation
// detail of ./vfs: real filesystems don't expose inode numbers to
// userland either. Everything outside this directory should go through
// the path-based facade in ./fs.ts (ProjectFs/openProjectFs) instead of
// importing ProjectStore directly — the one exception is ProjectState.svelte,
// which needs whole-project operations (listProjects/createProject/
// renameProject/deleteProject) that have no path-based equivalent, since
// a "project" here is closer to a separate mounted volume than a path
// within one.
//
// Every method returns a Promise, even though every implementation so far
// (LocalStorageProjectStore, InMemoryProjectStore) is fully synchronous
// under the hood. That's deliberate: it keeps the interface shape
// identical to whatever a future network-backed (or sync-queue-backed)
// implementation will need, so adopting one later is a drop-in
// replacement — no call sites elsewhere in the app need to change.
import type { FileReplacement } from "./operations";
import type { FsDirectory, FsFile, FsNode, Project, Visibility } from "./types";

/**
 * What a tab had been shown of a project when it began an edit, as
 * `startEdit` answers it. Opaque to everyone but the store that made it.
 */
export interface EditStart {
  readonly refusals: number;
  readonly takenIn: number;
}

/** Where a new project goes and who sees it (database mode). */
export interface CreateProjectOptions {
  /**
   * Overrides the store's default namespace (the account's handle), so a
   * project can start in a group the account owns.
   */
  namespace?: string | undefined;
  /** Who may see it, from its first save on. Absent: the server's default. */
  visibility?: Visibility | undefined;
}

/**
 * The last argument of the calls that change files says when the edit began
 * (see `startEdit`); without it, it begins with the call.
 */
export interface ProjectStore {
  listProjects(): Promise<Project[]>;
  /**
   * Creates a project whose id is `<namespace>/<slug of name>` (see
   * ./projectId and ./slug), so the address is derived, never supplied.
   * Stores without namespaces and visibility ignore `options`.
   * Rejects with `DuplicateProjectError` when that address is taken, or
   * `InvalidProjectNameError` when the name has nothing usable in it.
   */
  createProject(name: string, options?: CreateProjectOptions): Promise<Project>;
  /**
   * Renames a project, re-deriving its slug from the new name (the namespace
   * stays) and carrying every one of its nodes to the new id. Returns the
   * project under its new address. Rejects if `id` doesn't exist, or if the
   * new address is taken (`DuplicateProjectError`) or unusable
   * (`InvalidProjectNameError`).
   */
  renameProject(id: string, name: string): Promise<Project>;
  /**
   * Gives up on a project of `createProject` whose files could not be saved,
   * so that its name is free again. Never touches a project that someone else
   * created at the address, unlike `deleteProject`.
   */
  abandonProject(id: string): Promise<void>;
  /** Also deletes every node belonging to the project. Rejects if `id` doesn't exist. */
  deleteProject(id: string): Promise<void>;

  /**
   * Returns every node belonging to `projectId`, in no particular order.
   * With `since`, an edit that began then looks something up: the caller of
   * that edit does not get to see what is read.
   */
  listNodes(projectId: string, since?: EditStart): Promise<FsNode[]>;
  /**
   * Notes where an edit of `projectId` begins, before anything is read for
   * it. The store refuses the edit when it touches files that others changed
   * after what the tab was shown until then. Only server stores, whose
   * projects others can change, have it.
   */
  startEdit?(projectId: string): EditStart;
  /**
   * Writes `entries` into `projectId` as one change: an entry with `content`
   * is a file (created or overwritten), one without is a directory, and
   * missing parent directories are created. Persisted once, so seeding a new
   * project from an example is one save rather than one per file.
   */
  writeFiles(
    projectId: string,
    entries: { path: string; content?: string }[],
    since?: EditStart,
  ): Promise<void>;
  /**
   * Writes and removes files as one change, checked against the same state it
   * is applied to: rejects with `StaleFilesError`, changing nothing, when one
   * of them holds none of its `expected` texts.
   */
  replaceFiles(
    projectId: string,
    files: readonly FileReplacement[],
    since?: EditStart,
  ): Promise<void>;
  /**
   * Creates a file. `parentId` must be `null` (project root) or the id of
   * an existing directory in the same project; rejects otherwise.
   */
  createFile(
    projectId: string,
    parentId: string | null,
    name: string,
    content: string,
    since?: EditStart,
  ): Promise<FsFile>;
  /** Same parentId rules as createFile. */
  createDirectory(
    projectId: string,
    parentId: string | null,
    name: string,
    since?: EditStart,
  ): Promise<FsDirectory>;
  /** Bumps the file's revision and updatedAt. Rejects if `fileId` is a directory or doesn't exist. */
  updateFileContent(
    projectId: string,
    fileId: string,
    content: string,
    since?: EditStart,
  ): Promise<void>;
  /** Rejects if `nodeId` doesn't exist. */
  renameNode(
    projectId: string,
    nodeId: string,
    name: string,
    since?: EditStart,
  ): Promise<void>;
  /**
   * Re-parents `nodeId` under `newParentId` (`null` = project root).
   * Rejects if the new parent doesn't exist, isn't a directory, belongs
   * to a different project, or the move would create a cycle (moving a
   * node under itself or one of its own descendants).
   */
  moveNode(
    projectId: string,
    nodeId: string,
    newParentId: string | null,
    since?: EditStart,
  ): Promise<void>;
  /** Recursively deletes `nodeId` and everything nested under it. Rejects if it doesn't exist. */
  deleteNode(
    projectId: string,
    nodeId: string,
    since?: EditStart,
  ): Promise<void>;
  /**
   * Drops the session read cache so the next read starts from the backend
   * truth again. Used when something else may have written behind this
   * store's back (a collaborator's edit the live state announced): without it a
   * follower tab would keep rendering its stale snapshot forever.
   */
  invalidate(): void;
  /**
   * Forgets everything held for `projectId`, which is not at its address any
   * more: deleted, out of this tab's sight, or moved to `movedTo` (edits not
   * saved yet go with it). The project list is read again. Only server
   * stores, whose projects others can change, have it.
   */
  evict?(projectId: string, movedTo?: string): void;
  /** Reads the project list again; keeps the last one when that fails. */
  refreshList?(): Promise<void>;
  /** The server's version of `projectId` that reads answer from, or null
   * when none is known. Only server stores have versions. */
  version?(projectId: string): string | null;
  /** Whether reads of `projectId` answer from this tab's own copy, which has
   * edits not saved yet, because the server could not be asked what else
   * changed. `invalidate` and read again to have it asked again. */
  outdated?(projectId: string): boolean;
  /**
   * Pins `projectId`'s reads to a past state (`revision=12` or
   * `baseline=pdr`, see ../history/history.ts), or back to the newest with
   * "". Writes to a pinned project are refused. Only stores with history
   * (a database-mode server) have it.
   */
  pin?(projectId: string, query: string): Promise<void>;
}
