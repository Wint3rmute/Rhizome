// The `ProjectStore` over rhizome-server's per-project API (folder mode,
// proposal 0007). Nothing is loaded up front: `GET /api/projects` lists the
// projects without their files, and a project's tree is fetched from
// `GET /api/projects/{namespace}/{slug}/files` the first time something reads
// it, then kept for the page's lifetime like the browser store keeps its blob.
//
// Inside a project everything works as in the browser store: the same pure
// operations (./operations) run on a snapshot holding just that project, and
// a mutation that changes the project's file set saves it with one
// `PATCH .../files` carrying only the files that changed (or a whole-tree
// `PUT .../files` when its directories changed or most of it did),
// compare-and-swapped against the version the snapshot is
// at: the one `GET .../files` read it at, then each save's answer. A refused
// write (409: someone else holds the lock, or the project moved on) rejects
// the mutation and every one queued behind it, and drops the snapshot, so the
// next read starts from the server's truth.
//
// A save that got no answer (the network dropped, the answer broke off, the
// server failed) may or may not have landed. The snapshot keeps the edit, and before the project is
// saved again the store reads what the server has and merges the two file by
// file (./reconcile), so neither the edit nor someone else's is lost.
// It does so only when that is the same project: a version names its project
// in database mode, and the save that creates one carries a mark that the
// server answers back. Edits of a project that is not there any more are
// handed over whole (`onRejected`) instead of being mixed into another one.
//
// When another tab saves, the live state passes on which files changed
// (`noteSaved`). The reload that follows fetches only those, with
// `GET .../files?path=`, when this tab is at the version that save
// replaced; anything else reloads the whole tree.
//
// Renaming and deleting are one request each (`PATCH` and `DELETE` on the
// project): the server moves a renamed project's directory as a whole, so its
// files keep their history and nothing is written twice.
//
// Every request names the tab and the display name (../collab/identity); the
// server's session cookie rides along on its own.
import * as ops from "./operations";
import { emptyVfsData, type VfsData } from "./operations";
import type { CreateProjectOptions, EditStart, ProjectStore } from "./store";
import {
  type FsDirectory,
  type FsFile,
  type FsNode,
  type Project,
  ProjectSchema,
} from "./types";
import { generateId } from "./ids";
import { type FileEntry, mergeFiles } from "./reconcile";
import { nodePaths, projectFiles } from "./tree";
import {
  DuplicateProjectError,
  InvalidProjectNameError,
  projectSlug,
  TrashedProjectError,
} from "./slug";
import { LOCAL_NAMESPACE, projectParams } from "./projectId";
import { isUnloading, KEEPALIVE_LIMIT_BYTES } from "./unloading";
import { type FetchLike, isLockRefusal, statusError } from "./vfsStore";
import { identityHeaders } from "../collab/identity";
import { takeSaveHints } from "./saveHints";

/** One file or directory as the server lists it (`content` absent: a directory). */
export interface ServerFile {
  path: string;
  content?: string;
  updatedAt?: string;
}

/** A project's snapshot, and its file set as the server last stored it. */
interface LoadedProject {
  data: VfsData;
  /** `projectFiles` of the stored tree. */
  stored: FileEntry[];
  /**
   * The server's version of the stored tree, the base the next save is
   * checked against; null when there is none to check (a project not
   * saved yet).
   */
  version: string | null;
  /**
   * The file sets of saves that are not answered. While there is one,
   * `stored` and `version` may be behind the server.
   */
  sent: FileEntry[][];
  /**
   * The paths of each unsaved change over several files that only makes sense
   * as a whole (an undo step).
   */
  atomic: string[][];
  /** The mark of the save that created the project, when it is known. */
  creation: string | null;
}

/** Unsaved edits of a project that is not at its address any more. */
export interface RejectedDraft {
  /** The project they were made in, as it was known here. */
  project: Project;
  /** Its files with the edits: directories have no `content`. */
  files: { path: string; content?: string }[];
}

/** What came of asking the server about a snapshot with unsaved edits. */
interface Reconciled {
  /** The snapshot to go on from; null when the project is gone. */
  loaded: LoadedProject | null;
  /** Whether the server has a project there at all. */
  exists: boolean;
  /** The paths taken from the server. */
  remote: string[];
  /** Those of them that were edited here too. */
  conflicts: string[];
  /** The snapshot asked about, when it is not of the project there. */
  rejected: LoadedProject | null;
}

/** What a read of a project came to. */
interface ReadProject {
  loaded: LoadedProject | null;
  /** What became of the unsaved edits it took in, when there were some. */
  outcome?: Reconciled;
  /** Whether the server did not answer, so `loaded` is this tab's own copy. */
  outdated: boolean;
}

/** A read of a project without unsaved edits. */
function plainRead(loaded: LoadedProject | null): ReadProject {
  return { loaded, outdated: false };
}

/** A save someone else made, as the live state announced it. */
export interface RemoteSave {
  /** The project's version after it. */
  version: string;
  /** The version it replaced, when it named the files it changed. */
  previous?: string;
  /** The files it changed or deleted. */
  paths?: string[];
}

/** What to fetch instead of the whole tree: a save's files, on top of `base`. */
interface Patchable {
  base: LoadedProject;
  version: string;
  paths: string[];
}

/**
 * Thrown for an answer that says it succeeded and then breaks off, or is not
 * what the server sends. Nothing may be concluded from it: an empty project
 * and half of one look the same.
 */
class IncompleteAnswerError extends Error {
  constructor(what: string) {
    super(`${what}: the server's answer was incomplete`);
    this.name = "IncompleteAnswerError";
  }
}

/** Thrown for a save that may have landed: no (whole) answer, or the server failed. */
function isUncertain(error: unknown): boolean {
  if (error instanceof TypeError || error instanceof IncompleteAnswerError)
    return true;
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 500;
}

/**
 * The files `next` changes in `stored` (both canonical file sets):
 * each changed or new file's content, `null` for a deleted one. Null when
 * the whole tree is the better save: the server holds nothing yet, a
 * directory was added or removed, or most files changed. The server may
 * hold one of the `sent` file sets instead of `stored`: the files that
 * `next` changes in those are named too, so the result is `next` either way.
 */
export function fileChanges(
  stored: FileEntry[],
  next: FileEntry[],
  sent: FileEntry[][] = [],
): Record<string, string | null> | null {
  if (sent.length > 0) {
    const all = new Map<string, string | null>();
    for (const base of [stored, ...sent]) {
      if (sameFiles(base, next)) continue;
      const changes = fileChanges(base, next);
      if (changes === null) return null;
      for (const [path, content] of Object.entries(changes))
        all.set(path, content);
    }
    return Object.fromEntries(all);
  }
  if (stored.length === 0) return null;
  const dirs = (entries: FileEntry[]): string =>
    JSON.stringify(
      entries
        .filter((entry) => entry.content === undefined)
        .map((entry) => entry.path),
    );
  if (dirs(stored) !== dirs(next)) return null;
  const old = new Map(
    stored.flatMap((entry) =>
      entry.content === undefined ? [] : [[entry.path, entry.content] as const],
    ),
  );
  // Not a plain object: a file may be called `__proto__`.
  const changes = new Map<string, string | null>();
  for (const entry of next) {
    if (entry.content === undefined) continue;
    if (old.get(entry.path) !== entry.content) {
      changes.set(entry.path, entry.content);
    }
    old.delete(entry.path);
  }
  for (const path of old.keys()) {
    changes.set(path, null);
  }
  return changes.size * 2 > Math.max(stored.length, next.length)
    ? null
    : Object.fromEntries(changes);
}

/** How long edits that could not be saved wait for the first new try, and at
 * most for a later one. */
export const RESAVE_MS = 2_000;
export const RESAVE_MAX_MS = 30_000;

/** Options for `ServerProjectStore`; every one has a browser default. */
export interface ServerProjectStoreOptions {
  now?: () => string;
  fetch?: FetchLike;
  newId?: () => string;
  /** The identity headers sent with every request (tab and display name). */
  headers?: () => Record<string, string>;
  /** Called with the byte size of every project tree the store saves. */
  onPersisted?: (bytes: number) => void;
  /**
   * Called as a save of a project goes out; the function it returns is
   * called once the save is answered, with the version the server stored,
   * or null when it failed (the live state uses it to tell this tab's own
   * saves from everyone else's).
   */
  onSave?: (projectId: string) => (version: string | null) => void;
  /**
   * Called when edits whose save got no answer had to be dropped, because
   * the same files changed on the server too, with their paths.
   */
  onConflict?: (projectId: string, paths: string[]) => void;
  /**
   * Called with unsaved edits that have nowhere to go: their project is gone,
   * or another one is at its address now. The store does not keep them.
   */
  onRejected?: (draft: RejectedDraft) => void;
  /**
   * Called after a save that first took in what others had changed in the
   * project meanwhile: whoever shows it has to read it again.
   */
  onRemoteMerged?: (projectId: string) => void;
  /** Called when the last edits of a project were not saved, and with
   * `false` once nothing is waiting any more. */
  onUnsaved?: (projectId: string, unsaved: boolean) => void;
  /**
   * The namespace new projects go in: `local` in folder mode (the default),
   * the account's handle in database mode, where asking may make a guest
   * account first.
   */
  namespace?: () => Promise<string>;
}

/**
 * The body of a failed response, trimmed: server messages are short plain
 * text or JSON, error pages can be long HTML.
 */
async function responseDetail(response: Response): Promise<string> {
  try {
    const text = (await response.text()).trim();
    return text.length > 300 ? `${text.slice(0, 300)}…` : text;
  } catch {
    return "";
  }
}

/** Reads a JSON body, or null when it is not JSON. */
async function responseJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

/**
 * Whether `response` is a redirect: the project moved (database mode answers
 * its old address with 308). With `redirect: "manual"` a browser hands back
 * an opaque redirect instead of the 308 itself.
 */
function isRedirect(response: Response): boolean {
  return (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  );
}

/** A project as the API describes it, or null for anything else. */
function parseProject(raw: unknown): Project | null {
  const result = ProjectSchema.safeParse(raw);
  return result.success ? result.data : null;
}

/** The files of a `GET .../files` answer, or null when it is not a whole one. */
function parseFiles(raw: unknown): ServerFile[] | null {
  if (!Array.isArray(raw)) return null;
  const files: ServerFile[] = [];
  for (const entry of raw as unknown[]) {
    if (typeof entry !== "object" || entry === null) return null;
    const { path, content, updatedAt } = entry as Record<string, unknown>;
    if (typeof path !== "string" || path === "") return null;
    if (content !== undefined && typeof content !== "string") return null;
    files.push({
      path,
      ...(content !== undefined && { content }),
      ...(typeof updatedAt === "string" ? { updatedAt } : {}),
    });
  }
  return files;
}

/**
 * The nodes of a project tree. A node's id is the project id plus its path,
 * unique across the store like every node id (see ./types); parents the
 * listing leaves out are added as directories. `idOf` names the nodes
 * otherwise, always the same id for one path.
 */
export function nodesOf(
  project: Project,
  files: ServerFile[],
  idOf: (path: string) => string = (path) => `${project.id}/${path}`,
): FsNode[] {
  const nodes: FsNode[] = [];
  const seen = new Set<string>();
  const add = (path: string, file: ServerFile | null): void => {
    if (seen.has(path)) return;
    seen.add(path);
    const slash = path.lastIndexOf("/");
    const parentPath = slash === -1 ? null : path.slice(0, slash);
    if (parentPath !== null) add(parentPath, null);
    const base = {
      id: idOf(path),
      projectId: project.id,
      parentId: parentPath === null ? null : idOf(parentPath),
      name: slash === -1 ? path : path.slice(slash + 1),
    };
    if (file?.content === undefined) {
      nodes.push({ ...base, kind: "directory" });
    } else {
      nodes.push({
        ...base,
        kind: "file",
        content: file.content,
        revision: 0,
        updatedAt: file.updatedAt ?? project.updatedAt,
      });
    }
  };
  // Files first: a path listed as a file must not be shadowed by the
  // directory a deeper entry would otherwise add for it.
  for (const file of files)
    if (file.content !== undefined) add(file.path, file);
  for (const file of files) add(file.path, file);
  return nodes;
}

/** The canonical file sets of the trees read so far. A tree never changes: an
 * operation makes a new one (./operations). */
const fileSets = new WeakMap<
  FsNode[],
  { projectId: string; files: FileEntry[] }
>();

/** The canonical file set of `projectId` in `data`. */
function filesOf(projectId: string, data: VfsData): FileEntry[] {
  const known = fileSets.get(data.nodes);
  if (known?.projectId === projectId) return known.files;
  const files = projectFiles(projectId, data.nodes);
  fileSets.set(data.nodes, { projectId, files });
  return files;
}

/** Whether two canonical file sets are the same. */
function sameFiles(a: FileEntry[], b: FileEntry[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every(
        ({ path, content }, index) =>
          path === b[index]?.path && content === b[index].content,
      ))
  );
}

/** `loaded` as the snapshot of `project`, wherever that lives now. A version
 * does not depend on the address. */
function readdressed(loaded: LoadedProject, project: Project): LoadedProject {
  return {
    ...loaded,
    data: {
      ...loaded.data,
      projects: [project],
      nodes: loaded.data.nodes.map((node) => ({
        ...node,
        projectId: project.id,
      })),
    },
  };
}

/** The version a save names that creates its project: refused when there is
 * one at the address by now. */
const NO_PROJECT_VERSION = "0";

/** The refusal of a project of this tab that someone else's came before. */
function takenAddress(projectId: string, name = projectId): Error {
  const { project: slug } = projectParams(projectId);
  return Object.assign(new DuplicateProjectError(slug, name), { status: 409 });
}

/** What tells the project a version is of from any other one at the same
 * address; null in folder mode, which knows nothing that does. */
function identityOf(version: string): string | null {
  const dash = version.indexOf("-");
  return dash === -1 ? null : version.slice(dash + 1);
}

/** Whether `head`, read from the server, is the project `local` is of. */
function isSameProject(local: LoadedProject, head: LoadedProject): boolean {
  if (local.version !== null && head.version !== null)
    return identityOf(local.version) === identityOf(head.version);
  // Created here, unless someone else was first. A server that does not know
  // (it was restarted since) leaves only the files to go by.
  return head.creation === null
    ? local.sent.some((files) => sameFiles(files, head.stored))
    : head.creation === local.creation;
}

/** The paths whose entries differ between two canonical file sets. */
function changedPaths(a: FileEntry[], b: FileEntry[]): string[] {
  if (a === b) return [];
  const rest = new Map(a.map((entry) => [entry.path, entry]));
  const changed: string[] = [];
  for (const entry of b) {
    const old = rest.get(entry.path);
    rest.delete(entry.path);
    if (old === undefined || old.content !== entry.content)
      changed.push(entry.path);
  }
  return [...changed, ...rest.keys()];
}

/** What a tab's snapshots of a project took over from the server. */
interface TakenIn {
  /** How often they did. */
  count: number;
  /** How much of it whoever shows the project read, or was told to read. */
  announced: number;
  /** When (by `count`) each path last was. */
  paths: Map<string, number>;
}

/** The `ProjectStore` of folder mode. See the top of this file. */
export class ServerProjectStore implements ProjectStore {
  private readonly origin: string;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => string;
  private readonly newId: () => string;
  private readonly headers: () => Record<string, string>;
  private readonly onPersisted: ((bytes: number) => void) | undefined;
  private readonly onSave: (
    projectId: string,
  ) => (version: string | null) => void;
  private readonly onConflict: (projectId: string, paths: string[]) => void;
  private readonly onRejected: (draft: RejectedDraft) => void;
  private readonly onRemoteMerged: (projectId: string) => void;
  private readonly onUnsaved: (projectId: string, unsaved: boolean) => void;
  // Projects with edits that were not saved: they are still in a snapshot, or
  // were refused and may still be on the page until it reads the project.
  private readonly unsavedEdits = new Set<string>();
  // The next try to save them, and how long it waits.
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelay = RESAVE_MS;
  private resaving = false;
  private readonly namespace: () => Promise<string>;
  /**
   * Database mode (a namespace was given): whoever creates a project there
   * owns it, which the server would only tell after a fresh listing.
   */
  private readonly ownsCreated: boolean;

  // The project list, fetched on first use and kept up to date by this
  // store's own creates, renames, deletes and saves.
  private list: Map<string, Project> | null = null;
  private pendingList: Promise<Map<string, Project>> | null = null;
  // Loaded projects, and the loads in flight (so concurrent first reads of
  // one project share one request).
  private readonly loaded = new Map<string, LoadedProject>();
  private readonly pendingLoads = new Map<string, Promise<ReadProject>>();
  // Projects created here that the server does not know yet: nothing has
  // been saved for them, so there is nothing to read back.
  private readonly unsaved = new Map<string, Project>();
  // Projects created or renamed in this page, as this page knows them. They
  // are listed even while the server does not list them (it lists a project
  // once it holds `main.hcl`), and under the name typed here: folder mode
  // names a project after its directory, so a fresh one would otherwise show
  // its slug until the page reloads.
  private readonly local = new Map<string, Project>();
  // Mutations run one at a time, each starting from the state the previous
  // one left (see VfsProjectStore).
  private writeChain: Promise<unknown> = Promise.resolve();
  // How many saves of each project were refused. A mutation still queued
  // when one is was composed from the snapshot that refusal dropped, so it
  // is refused too instead of landing on top of what the server has now.
  private readonly refusals = new Map<string, number>();
  // Bumped when the list is dropped: a read of it that started before must
  // not bring it back. (A read of a project is overtaken once it is not the
  // one in `pendingLoads` any more.)
  private listEpoch = 0;
  // Projects pinned to a past state: the `revision=`/`baseline=` query their
  // reads carry. A pinned project is read-only.
  private readonly pins = new Map<string, string>();
  // Saves made elsewhere that named their files, merged while they chain
  // (each one replaced the version the one before made), until the next
  // invalidate() uses them.
  private readonly remoteSaves = new Map<
    string,
    { previous: string; version: string; paths: Set<string> }
  >();
  // Projects invalidate() dropped that the next load patches rather than
  // fetches whole.
  private readonly patchable = new Map<string, Patchable>();
  // Snapshots invalidate() dropped that hold edits the server may not have:
  // the next load merges them with what it reads.
  private readonly unresolved = new Map<string, LoadedProject>();
  // Projects read from this tab's own copy, since the server did not answer
  // what it has besides the unsaved edits in there.
  private readonly outdatedReads = new Set<string>();
  // What the last dropped snapshot showed, to tell what the next one changes.
  private readonly dropped = new Map<string, FileEntry[]>();
  // A mutation may have been composed before a snapshot took in someone
  // else's change, however long it was queued: it may not touch those files.
  private readonly takenIn = new Map<string, TakenIn>();

  constructor(baseUrl: string, opts: ServerProjectStoreOptions = {}) {
    this.origin = baseUrl.replace(/\/+$/, "");
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.now = opts.now ?? (() => new Date().toISOString());
    this.newId = opts.newId ?? generateId;
    this.headers = opts.headers ?? identityHeaders;
    this.onPersisted = opts.onPersisted;
    this.onSave = opts.onSave ?? (() => () => undefined);
    this.onConflict = opts.onConflict ?? (() => undefined);
    this.onRejected = opts.onRejected ?? (() => undefined);
    this.onRemoteMerged = opts.onRemoteMerged ?? (() => undefined);
    this.onUnsaved = opts.onUnsaved ?? (() => undefined);
    this.namespace = opts.namespace ?? (() => Promise.resolve(LOCAL_NAMESPACE));
    this.ownsCreated = opts.namespace !== undefined;
  }

  /** `/api/projects/<namespace>/<slug>`, each part encoded. */
  private projectUrl(projectId: string): string {
    const { namespace, project } = projectParams(projectId);
    return `${this.origin}/api/projects/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}`;
  }

  /** A failed request as an Error carrying its status and the server's reason. */
  private async httpError(
    what: string,
    response: Response,
    projectId: string | null,
  ): Promise<Error> {
    const detail = await responseDetail(response);
    const message = detail
      ? `${what}: HTTP ${String(response.status)} – ${detail}`
      : `${what}: HTTP ${String(response.status)}`;
    // Forwarded to Sentry Logs in prod (see hooks.client.ts): lock and
    // version refusals are otherwise only visible as toasts.
    console.error(
      projectId === null ? message : `${message} for project "${projectId}"`,
      { projectId, status: response.status, detail },
    );
    return statusError(message, response.status);
  }

  /** Notes whether `projectId` has edits that were not saved. */
  private noteUnsaved(projectId: string, unsaved: boolean): void {
    if (unsaved) this.unsavedEdits.add(projectId);
    else this.unsavedEdits.delete(projectId);
    this.onUnsaved(projectId, unsaved);
    this.scheduleResave();
  }

  /** The projects with unsaved edits this store still has. */
  private waitingEdits(): string[] {
    return [...this.unsavedEdits].filter((id) => {
      const loaded = this.loaded.get(id);
      return (
        this.unresolved.has(id) ||
        (loaded !== undefined && !this.isClean(id, loaded))
      );
    });
  }

  /** Has waiting edits saved in a while, ever later while that fails. */
  private scheduleResave(): void {
    if (this.resaving || isUnloading()) return;
    if (this.unsavedEdits.size === 0) {
      if (this.retryTimer !== null) clearTimeout(this.retryTimer);
      this.retryTimer = null;
      this.retryDelay = RESAVE_MS;
      return;
    }
    if (this.retryTimer !== null || this.waitingEdits().length === 0) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.resave();
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, RESAVE_MAX_MS);
  }

  /**
   * Saves the edits that are waiting now, without holding out for the next
   * try: the server can be reached again. Never throws.
   */
  async retryUnsaved(): Promise<void> {
    this.retryDelay = RESAVE_MS;
    await this.resave();
  }

  private async resave(): Promise<void> {
    if (this.resaving) return;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.resaving = true;
    try {
      await Promise.allSettled(
        this.waitingEdits()
          .filter((id) => !this.pins.has(id))
          .map((id) =>
            // Changes nothing, so it saves just what is waiting, the way any
            // edit does: merged with what others changed meanwhile.
            this.mutateProject(id, (data) => {
              if (!data.projects.some((project) => project.id === id))
                throw new Error(`No project with id "${id}"`);
              return { data, value: undefined };
            }),
          ),
      );
    } finally {
      this.resaving = false;
    }
    this.scheduleResave();
  }

  /** Notes that whoever shows `projectId` has read `loaded`. */
  private noteShown(projectId: string, loaded: LoadedProject): void {
    // An overtaken read is not what the page goes on from.
    if (this.loaded.get(projectId) !== loaded) return;
    const taken = this.takenIn.get(projectId);
    if (taken !== undefined) taken.announced = taken.count;
    // A refused edit is gone from the page now; others are not.
    if (
      this.unsavedEdits.has(projectId) &&
      !this.pins.has(projectId) &&
      !this.unresolved.has(projectId) &&
      this.isClean(projectId, loaded)
    )
      this.noteUnsaved(projectId, false);
  }

  /** Notes that the snapshot of `projectId` now has others' `paths`. */
  private noteTakenIn(projectId: string, paths: string[]): void {
    if (paths.length === 0) return;
    const taken = this.takenIn.get(projectId) ?? {
      count: 0,
      announced: 0,
      paths: new Map<string, number>(),
    };
    this.takenIn.set(projectId, taken);
    taken.count += 1;
    for (const path of paths) taken.paths.set(path, taken.count);
  }

  /** Has whoever shows `projectId` read what its snapshot took in. */
  private announceTakenIn(projectId: string): void {
    const taken = this.takenIn.get(projectId);
    if (taken === undefined || taken.announced === taken.count) return;
    taken.announced = taken.count;
    this.onRemoteMerged(projectId);
  }

  /** Hands over the edits in `loaded`, which cannot be saved any more. */
  private reject(projectId: string, loaded: LoadedProject): void {
    const project = loaded.data.projects[0];
    if (project === undefined || this.isClean(projectId, loaded)) return;
    this.onRejected({ project, files: filesOf(projectId, loaded.data) });
  }

  /** Queues `task` behind every mutation still running. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    // An unloading page cannot wait for the write in flight: that one is a
    // two-step fetch the unload cancels, and everything queued behind it
    // would be lost with it. The cache already holds its change, so the
    // last mutation derives from it directly.
    const after = isUnloading() ? Promise.resolve() : this.writeChain;
    const result = after.then(task);
    // Keep the queue alive when this one rejects.
    this.writeChain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  // ── Reads ────────────────────────────────────────────────────────────────

  private async loadList(): Promise<Map<string, Project>> {
    if (this.list !== null) return this.list;
    const epoch = this.listEpoch;
    this.pendingList ??= this.fetchList();
    const pending = this.pendingList;
    try {
      const list = await pending;
      if (this.listEpoch !== epoch) return list;
      this.list ??= list;
      return this.list;
    } finally {
      if (this.pendingList === pending) this.pendingList = null;
    }
  }

  private async fetchList(): Promise<Map<string, Project>> {
    // What this page knows of projects the server has had before it answers.
    const saved = [...this.local].filter(([id]) => !this.unsaved.has(id));
    const response = await this.fetchImpl(`${this.origin}/api/projects`, {
      headers: this.headers(),
    });
    if (!response.ok) {
      throw await this.httpError("Project list fetch failed", response, null);
    }
    const body = (await responseJson(response)) as {
      projects?: unknown;
    } | null;
    if (!Array.isArray(body?.projects))
      throw new IncompleteAnswerError("Project list fetch failed");
    const list = new Map<string, Project>();
    for (const raw of body.projects as unknown[]) {
      const project = parseProject(raw);
      if (project !== null) list.set(project.id, project);
    }
    for (const [id, known] of saved) {
      if (this.local.get(id) !== known) continue;
      const listed = list.get(id);
      if (listed === undefined) {
        // A project without `main.hcl` is never listed.
        if (this.listable(id)) this.local.delete(id);
        continue;
      }
      // The server names a project after its slug when it is created, and
      // folder mode knows no other name: the one typed here stays.
      if (!this.ownsCreated) continue;
      if (listed.name === projectParams(id).project)
        this.local.set(id, { ...listed, name: known.name });
      else this.local.delete(id);
    }
    return list;
  }

  /** Whether the server would list `projectId`, going by its files here. */
  private listable(projectId: string): boolean {
    const nodes = this.loaded.get(projectId)?.data.nodes;
    return (
      nodes === undefined ||
      nodes.some((node) => node.parentId === null && node.name === "main.hcl")
    );
  }

  async refreshList(): Promise<void> {
    const last = this.list;
    this.invalidateList();
    try {
      await this.loadList();
    } catch (error) {
      if (last === null) throw error;
      this.list ??= last;
    }
  }

  /** The project's snapshot, loaded on first use; null when it does not exist. */
  private async load(projectId: string): Promise<LoadedProject | null> {
    const cached = this.loaded.get(projectId);
    if (cached !== undefined) return cached;
    const unsaved = this.unsaved.get(projectId);
    if (unsaved !== undefined) {
      const fresh: LoadedProject = {
        data: { version: 1, projects: [unsaved], nodes: [] },
        stored: [],
        version: null,
        sent: [],
        atomic: [],
        creation: generateId(),
      };
      this.loaded.set(projectId, fresh);
      return fresh;
    }
    let pending = this.pendingLoads.get(projectId);
    if (pending === undefined) {
      const patch = this.patchable.get(projectId);
      this.patchable.delete(projectId);
      const unresolved = this.pins.has(projectId)
        ? undefined
        : this.unresolved.get(projectId);
      if (unresolved !== undefined)
        pending = this.loadUnresolved(projectId, unresolved);
      else if (patch !== undefined)
        pending = this.fetchPatched(projectId, patch).then(plainRead);
      else pending = this.fetchProject(projectId).then(plainRead);
      this.pendingLoads.set(projectId, pending);
    }
    try {
      const { loaded, outcome, outdated } = await pending;
      // Whoever settles first caches it; the rest share that one.
      const existing = this.loaded.get(projectId);
      if (existing !== undefined) return existing;
      // What was dropped meanwhile must not come back, and unsaved edits
      // stay set aside for the read that will be the last.
      if (this.pendingLoads.get(projectId) !== pending) return loaded;
      if (outcome !== undefined) {
        this.unresolved.delete(projectId);
        this.settle(projectId, outcome);
      }
      if (outdated) {
        this.unresolved.delete(projectId);
        this.outdatedReads.add(projectId);
      } else this.outdatedReads.delete(projectId);
      if (loaded === null) {
        // It is gone, so it must not stay listed either.
        this.local.delete(projectId);
        this.list?.delete(projectId);
        if (this.unsavedEdits.has(projectId))
          this.noteUnsaved(projectId, false);
        return null;
      }
      this.loaded.set(projectId, loaded);
      const shown = this.dropped.get(projectId);
      this.dropped.delete(projectId);
      if (shown !== undefined) {
        this.noteTakenIn(
          projectId,
          changedPaths(shown, filesOf(projectId, loaded.data)),
        );
      }
      return loaded;
    } finally {
      if (this.pendingLoads.get(projectId) === pending) {
        this.pendingLoads.delete(projectId);
      }
    }
  }

  /** `load`, until nothing overtakes it: an edit has to start from there. */
  private async loadToEdit(projectId: string): Promise<LoadedProject | null> {
    for (;;) {
      const loaded = await this.load(projectId);
      const overtaken =
        loaded === null
          ? this.unresolved.has(projectId)
          : this.loaded.get(projectId) !== loaded;
      if (!overtaken) return loaded;
    }
  }

  private async fetchProject(projectId: string): Promise<LoadedProject | null> {
    const pin = this.pins.get(projectId);
    const response = await this.fetchImpl(
      `${this.projectUrl(projectId)}/files${pin === undefined ? "" : `?${pin}`}`,
      { headers: this.headers() },
    );
    if (response.status === 404) return null;
    if (!response.ok) {
      throw await this.httpError("Project fetch failed", response, projectId);
    }
    const body = (await responseJson(response)) as {
      project?: unknown;
      version?: unknown;
      creation?: unknown;
      files?: unknown;
    } | null;
    const files = parseFiles(body?.files);
    if (files === null || typeof body?.version !== "string")
      throw new IncompleteAnswerError("Project fetch failed");
    const listed = parseProject(body.project);
    // A renamed or moved project answers from its new address: it is not
    // here any more (the project layout follows it there).
    if (listed !== null && listed.id !== projectId) return null;
    const now = this.now();
    const project =
      this.local.get(projectId) ??
      (listed?.id === projectId
        ? listed
        : { id: projectId, name: projectId, createdAt: now, updatedAt: now });
    const data: VfsData = {
      version: 1,
      projects: [project],
      nodes: nodesOf(project, files),
    };
    return {
      data,
      stored: filesOf(projectId, data),
      version: body.version,
      sent: [],
      atomic: [],
      creation: typeof body.creation === "string" ? body.creation : null,
    };
  }

  /**
   * Asks the server what it has besides the edits in `local`, and merges the
   * two (see `mergeFiles`) when that is the same project. Changes nothing
   * here: `settle` applies the outcome.
   */
  private async reconcile(
    projectId: string,
    local: LoadedProject,
  ): Promise<Reconciled> {
    const head = await this.fetchProject(projectId);
    const outcome = { remote: [], conflicts: [], rejected: null };
    if (head === null) {
      // The save that would have created it never landed.
      if (local.version === null && this.unsaved.has(projectId))
        return { ...outcome, exists: false, loaded: { ...local, sent: [] } };
      return { ...outcome, exists: false, loaded: null, rejected: local };
    }
    if (!isSameProject(local, head))
      return { ...outcome, exists: true, loaded: head, rejected: local };
    const merged = mergeFiles(
      local.stored,
      filesOf(projectId, local.data),
      head.stored,
      local.sent,
      local.atomic,
    );
    const taken = new Set(merged.remote);
    return {
      exists: true,
      loaded: {
        ...head,
        atomic: local.atomic.filter(
          (paths) => !paths.some((path) => taken.has(path)),
        ),
        data:
          merged.remote.length === 0
            ? local.data
            : this.withFiles(projectId, local.data, head.data, merged.files),
      },
      remote: merged.remote,
      conflicts: merged.conflicts,
      rejected: null,
    };
  }

  /** Applies what `reconcile` found out, besides the snapshot itself. */
  private settle(projectId: string, outcome: Reconciled): void {
    if (outcome.exists) this.unsaved.delete(projectId);
    this.outdatedReads.delete(projectId);
    if (outcome.conflicts.length > 0)
      this.onConflict(projectId, outcome.conflicts);
    if (outcome.rejected !== null) {
      // The name typed here was the other project's, and so are the edits
      // still queued.
      this.local.delete(projectId);
      this.invalidateList();
      this.refusals.set(projectId, (this.refusals.get(projectId) ?? 0) + 1);
      this.reject(projectId, outcome.rejected);
    }
  }

  /**
   * Finds out what became of the save that creates `projectId`, whose files
   * are `held`, and goes on from there: the project is there with all of them
   * (`saved`) or not all (`changed`), it is not there (`open`), someone else
   * created one first (`lost`, and the page goes on with that one), or there
   * was no answer (`unknown`).
   */
  private async settleCreation(
    projectId: string,
    held: LoadedProject,
  ): Promise<"saved" | "changed" | "open" | "lost" | "unknown"> {
    let outcome: Reconciled;
    try {
      outcome = await this.reconcile(projectId, held);
    } catch (error) {
      if (!isUncertain(error)) throw error;
      return "unknown";
    }
    this.settle(projectId, outcome);
    const { loaded } = outcome;
    if (loaded === null) this.loaded.delete(projectId);
    else this.loaded.set(projectId, loaded);
    if (outcome.rejected !== null) {
      this.noteTakenIn(
        projectId,
        changedPaths(
          filesOf(projectId, held.data),
          loaded === null ? [] : filesOf(projectId, loaded.data),
        ),
      );
      return "lost";
    }
    if (!outcome.exists || loaded === null) return "open";
    this.noteTakenIn(projectId, outcome.remote);
    return this.isClean(projectId, loaded) ? "saved" : "changed";
  }

  /** `data` holding `files`; nodes at a path it already has keep their id. */
  private withFiles(
    projectId: string,
    data: VfsData,
    head: VfsData,
    files: FileEntry[],
  ): VfsData {
    const project = data.projects[0] ?? head.projects[0];
    if (project === undefined) return head;
    const ids = new Map<string, string>();
    const stamps = new Map<string, string>();
    for (const [nodes, known] of [
      [head.nodes, false],
      [data.nodes, true],
    ] as const) {
      const paths = nodePaths(projectId, nodes);
      for (const node of nodes) {
        const path = paths.get(node.id);
        if (path === undefined) continue;
        if (known) ids.set(path, node.id);
        if (node.kind === "file") stamps.set(path, node.updatedAt);
      }
    }
    const idOf = (path: string): string => {
      const id = ids.get(path) ?? this.newId();
      ids.set(path, id);
      return id;
    };
    const listed = files.map((file): ServerFile => {
      const updatedAt = stamps.get(file.path);
      return updatedAt === undefined ? file : { ...file, updatedAt };
    });
    return { ...data, nodes: nodesOf(project, listed, idOf) };
  }

  /** Loads a project whose dropped snapshot holds edits of its own. */
  private async loadUnresolved(
    projectId: string,
    local: LoadedProject,
  ): Promise<ReadProject> {
    try {
      const outcome = await this.reconcile(projectId, local);
      return { loaded: outcome.loaded, outcome, outdated: false };
    } catch (error) {
      // Still no answer: go on from what is here, for now (see `outdated`).
      if (!isUncertain(error)) throw error;
      return { loaded: local, outdated: true };
    }
  }

  /**
   * `patch.base` with the files of `patch.paths` fetched again, when the
   * server is still at `patch.version`; the whole tree otherwise.
   */
  private async fetchPatched(
    projectId: string,
    patch: Patchable,
  ): Promise<LoadedProject | null> {
    const query = patch.paths
      .map((path) => `path=${encodeURIComponent(path)}`)
      .join("&");
    const response = await this.fetchImpl(
      `${this.projectUrl(projectId)}/files?${query}`,
      { headers: this.headers() },
    );
    const body = response.ok
      ? ((await responseJson(response)) as {
          version?: unknown;
          files?: unknown;
          missing?: unknown;
        } | null)
      : null;
    // A save that came after: the patch would miss it.
    if (body?.version !== patch.version) return this.fetchProject(projectId);
    // Every path has to be answered, as a file or as gone: an answer that
    // leaves one out must not pass for the project's newest state.
    const received = parseFiles(body.files) ?? [];
    const answered = new Set<unknown>([
      ...received
        .filter((file) => file.content !== undefined)
        .map((file) => file.path),
      ...(Array.isArray(body.missing) ? (body.missing as unknown[]) : []),
    ]);
    if (!patch.paths.every((path) => answered.has(path)))
      return this.fetchProject(projectId);
    const project = patch.base.data.projects[0];
    if (project === undefined) return this.fetchProject(projectId);
    const changed = new Set(patch.paths);
    const updatedAt = new Map<string, string>();
    const { nodes } = patch.base.data;
    const paths = nodePaths(projectId, nodes);
    for (const node of nodes) {
      if (node.kind !== "file") continue;
      const path = paths.get(node.id);
      if (path !== undefined) updatedAt.set(path, node.updatedAt);
    }
    const files: ServerFile[] = [
      ...filesOf(projectId, patch.base.data)
        .filter((entry) => !changed.has(entry.path))
        .map((entry) => {
          const stamp = updatedAt.get(entry.path);
          return stamp === undefined ? entry : { ...entry, updatedAt: stamp };
        }),
      ...received.filter((file) => changed.has(file.path)),
    ];
    const data: VfsData = {
      version: 1,
      projects: [project],
      nodes: nodesOf(project, files),
    };
    return {
      data,
      stored: filesOf(projectId, data),
      version: patch.version,
      sent: [],
      atomic: [],
      creation: patch.base.creation,
    };
  }

  /**
   * Notes a save made in another tab, before the reload it causes: when it
   * names its files, that reload fetches only those (see `invalidate`).
   */
  noteSaved(projectId: string, save: RemoteSave): void {
    const { previous, paths } = save;
    if (previous === undefined || paths === undefined) {
      this.remoteSaves.delete(projectId);
      return;
    }
    const before = this.remoteSaves.get(projectId);
    if (before?.version === previous) {
      for (const path of paths) before.paths.add(path);
      before.version = save.version;
    } else {
      this.remoteSaves.set(projectId, {
        previous,
        version: save.version,
        paths: new Set(paths),
      });
    }
  }

  async listProjects(): Promise<Project[]> {
    const projects = new Map(await this.loadList());
    for (const project of this.local.values())
      projects.set(project.id, { ...projects.get(project.id), ...project });
    return [...projects.values()];
  }

  async listNodes(projectId: string, since?: EditStart): Promise<FsNode[]> {
    const loaded = await this.load(projectId);
    if (since === undefined && loaded !== null)
      this.noteShown(projectId, loaded);
    return loaded === null ? [] : ops.listNodes(loaded.data, projectId);
  }

  /**
   * Drops everything read from the server, so the next read starts from its
   * truth again (a collaborator's edit the live state announced). Projects
   * created here and not saved yet stay: the server has nothing to re-read.
   */
  pin(projectId: string, query: string): Promise<void> {
    if ((this.pins.get(projectId) ?? "") === query) return Promise.resolve();
    if (query === "") this.pins.delete(projectId);
    else this.pins.set(projectId, query);
    // The cached tree is the other state's.
    this.drop(projectId);
    this.patchable.delete(projectId);
    this.remoteSaves.delete(projectId);
    this.pendingLoads.delete(projectId);
    return Promise.resolve();
  }

  // Database listings supply the namespace display name that a first save
  // or rename does not return. Refresh the list without dropping open files.
  private invalidateList(): void {
    this.list = null;
    this.pendingList = null;
    this.listEpoch += 1;
  }

  /** Whether the server is known to have everything in `loaded`. */
  private isClean(projectId: string, loaded: LoadedProject): boolean {
    return (
      loaded.sent.length === 0 &&
      sameFiles(filesOf(projectId, loaded.data), loaded.stored)
    );
  }

  /** Forgets a snapshot, setting it aside when it holds unsaved edits. */
  private drop(projectId: string): void {
    const loaded = this.loaded.get(projectId);
    if (loaded === undefined) return;
    this.loaded.delete(projectId);
    this.dropped.set(projectId, filesOf(projectId, loaded.data));
    if (!this.isClean(projectId, loaded))
      this.unresolved.set(projectId, loaded);
  }

  /** Drops all state kept for `projectId`. */
  private forget(projectId: string): void {
    for (const kept of [
      this.loaded,
      this.pendingLoads,
      this.unsaved,
      this.local,
      this.pins,
      this.remoteSaves,
      this.patchable,
      this.unresolved,
      this.dropped,
    ]) {
      kept.delete(projectId);
    }
    this.outdatedReads.delete(projectId);
    this.list?.delete(projectId);
    if (this.unsavedEdits.has(projectId)) this.noteUnsaved(projectId, false);
  }

  evict(projectId: string, movedTo?: string): void {
    // Nobody else can have changed what the server never had.
    if (this.unsaved.has(projectId)) return;
    this.drop(projectId);
    const edits = this.unresolved.get(projectId);
    this.forget(projectId);
    // Edits still queued were made at the old address.
    this.refusals.set(projectId, (this.refusals.get(projectId) ?? 0) + 1);
    if (movedTo !== undefined) {
      // Whatever used to be at the new address is not there any more.
      this.forget(movedTo);
      const project = edits?.data.projects[0];
      if (edits !== undefined && project !== undefined) {
        this.unresolved.set(
          movedTo,
          readdressed(edits, { ...project, id: movedTo }),
        );
        this.noteUnsaved(movedTo, true);
      }
    } else if (edits !== undefined) {
      this.reject(projectId, edits);
    }
    this.invalidateList();
  }

  version(projectId: string): string | null {
    return this.loaded.get(projectId)?.version ?? null;
  }

  outdated(projectId: string): boolean {
    return this.outdatedReads.has(projectId);
  }

  invalidate(): void {
    this.invalidateList();
    this.patchable.clear();
    for (const [id, loaded] of [...this.loaded]) {
      if (this.unsaved.has(id)) continue;
      this.drop(id);
      // What changed since this snapshot is known: fetch only that.
      const save = this.remoteSaves.get(id);
      if (save === undefined) continue;
      if (
        loaded.version === save.previous &&
        !this.pins.has(id) &&
        !this.unresolved.has(id)
      ) {
        this.patchable.set(id, {
          base: loaded,
          version: save.version,
          paths: [...save.paths].sort(),
        });
      }
    }
    this.remoteSaves.clear();
    this.pendingLoads.clear();
  }

  // ── Saving ───────────────────────────────────────────────────────────────

  /**
   * Saves `files` as the project's tree, checked against the version `from`
   * is at (none for a project not saved yet), and answers the version the
   * server stored. Sends only what changed since
   * then when it can (see `fileChanges`).
   */
  private async saveFiles(
    projectId: string,
    files: FileEntry[],
    from: LoadedProject,
  ): Promise<string> {
    // While the page is unloading the write goes out as one `keepalive`
    // request, which the browser finishes after the page is gone. A write of
    // ours may still be in flight, and move the project on from the version
    // known here: `in_flight` tells the server to accept that, and only that.
    const leaving = isUnloading();
    // What the save did, for the server's audit trail: only described,
    // never applied.
    const hints = takeSaveHints();
    // Goes with the save that creates the project, so that it is never seen
    // by more people than its creator picked.
    const visibility = this.unsaved.get(projectId)?.visibility;
    const send = (method: "PUT" | "PATCH", payload: object) => {
      const body = JSON.stringify({
        ...payload,
        base_revision: from.version ?? NO_PROJECT_VERSION,
        ...(leaving && { in_flight: true }),
        ...(from.version === null &&
          from.creation !== null && { creation: from.creation }),
        ...(from.version === null &&
          visibility !== undefined && { visibility }),
        ...(hints !== undefined && { hints }),
      });
      return this.fetchImpl(`${this.projectUrl(projectId)}/files`, {
        method,
        headers: { "content-type": "application/json", ...this.headers() },
        body,
        ...(leaving && body.length < KEEPALIVE_LIMIT_BYTES
          ? { keepalive: true }
          : {}),
      });
    };
    const changes = fileChanges(from.stored, files, leaving ? from.sent : []);
    let response =
      changes === null
        ? await send("PUT", { files })
        : await send("PATCH", { changes });
    // Folder mode lists a project once it holds `main.hcl`, and only `PUT`
    // can change it before: the whole tree then. The version goes with it, so
    // a project that was deleted or moved is not made again (409).
    if (
      changes !== null &&
      response.status === 404 &&
      (from.version !== null || this.unsaved.has(projectId))
    ) {
      response = await send("PUT", { files });
    }
    if (!response.ok) {
      throw await this.httpError("Project save failed", response, projectId);
    }
    const saved = (await responseJson(response)) as {
      version?: unknown;
    } | null;
    if (typeof saved?.version !== "string")
      throw new IncompleteAnswerError("Project save failed");
    this.onPersisted?.(new TextEncoder().encode(JSON.stringify(files)).length);
    return saved.version;
  }

  startEdit(projectId: string): EditStart {
    return {
      refusals: this.refusals.get(projectId) ?? 0,
      takenIn: this.takenIn.get(projectId)?.announced ?? 0,
    };
  }

  /**
   * Runs `op` on the project's snapshot and saves the project when its file
   * set changed. A refused save drops the snapshot: the server never took
   * that state, so the next read starts from the truth, with the edits that
   * were waiting before this one merged in. A save that never
   * got an answer (offline, the page is unloading, or the server failed)
   * keeps it, since nothing says it is wrong. The next mutation first finds
   * out what the server has (`reconcile`), then saves it again.
   *
   * `since` is where the edit began: it is refused when it touches a file
   * that a snapshot took in from others since what the tab was shown then.
   * Until it is saved, an `atomic` one is kept or dropped as a whole.
   */
  private mutateProject<T>(
    projectId: string,
    op: (data: VfsData) => { data: VfsData; value: T },
    since = this.startEdit(projectId),
    atomic = false,
  ): Promise<T> {
    if (this.pins.has(projectId)) {
      return Promise.reject(
        statusError(
          `Project "${projectId}" shows a past state: go back to the latest to edit it`,
          409,
        ),
      );
    }
    const { refusals, takenIn: seen } = since;
    const checkRefusals = (): void => {
      if ((this.refusals.get(projectId) ?? 0) === refusals) return;
      throw statusError(
        `Project "${projectId}" changed before this edit was saved`,
        409,
      );
    };
    return this.enqueue(async () => {
      checkRefusals();
      const changedElsewhere = (): Error => {
        this.refusals.set(projectId, refusals + 1);
        this.noteUnsaved(projectId, true);
        return statusError(
          `Project "${projectId}" changed while its last save had no answer`,
          409,
        );
      };
      let loaded = (await this.loadToEdit(projectId)) ?? {
        data: emptyVfsData(),
        stored: [],
        version: null,
        sent: [],
        atomic: [],
        creation: null,
      };
      // The read may have found another project there.
      checkRefusals();
      let offline: Error | null = null;
      if (loaded.sent.length > 0 && !isUnloading()) {
        try {
          const outcome = await this.reconcile(projectId, loaded);
          // Evicted meanwhile: its edits went elsewhere already.
          checkRefusals();
          this.settle(projectId, outcome);
          if (outcome.rejected !== null || outcome.loaded === null) {
            // The next read starts from what is there now, if anything.
            this.loaded.delete(projectId);
            const refused = changedElsewhere();
            this.onRemoteMerged(projectId);
            throw refused;
          }
          loaded = outcome.loaded;
          this.loaded.set(projectId, loaded);
          this.noteTakenIn(projectId, outcome.remote);
        } catch (error) {
          if (!isUncertain(error)) throw error;
          offline = error as Error;
        }
      }
      const taken = this.takenIn.get(projectId);
      if (taken !== undefined && taken.count > seen) {
        // The caller composed this mutation before it saw the server's
        // changes: it may only touch the files they left alone.
        const before = filesOf(projectId, loaded.data);
        let after: FileEntry[];
        try {
          after = filesOf(projectId, op(loaded.data).data);
        } catch {
          this.announceTakenIn(projectId);
          throw changedElsewhere();
        }
        const edits = changedPaths(before, after);
        if (edits.some((path) => (taken.paths.get(path) ?? 0) > seen)) {
          this.announceTakenIn(projectId);
          throw changedElsewhere();
        }
      }
      const { data, value } = op(loaded.data); // throws for unknown projects
      const files = filesOf(projectId, data);
      const next: LoadedProject = { ...loaded, data };
      if (atomic)
        next.atomic = [
          ...loaded.atomic,
          changedPaths(filesOf(projectId, loaded.data), files),
        ];
      this.loaded.set(projectId, next);
      // Kept here, and saved once the server answers again.
      if (offline !== null) {
        this.noteUnsaved(projectId, true);
        throw offline;
      }
      if (
        [loaded.stored, ...loaded.sent].some((held) => !sameFiles(held, files))
      ) {
        // Only an unloading page gets here with saves still unanswered.
        next.sent = [...loaded.sent, files];
        const saved = this.onSave(projectId);
        try {
          next.version = await this.saveFiles(projectId, files, loaded);
          saved(next.version);
        } catch (error) {
          saved(null);
          // Evicted meanwhile: its edits went elsewhere already.
          if ((this.refusals.get(projectId) ?? 0) !== refusals) throw error;
          if (
            loaded.version === null &&
            this.unsaved.has(projectId) &&
            isLockRefusal(error) &&
            !isUnloading()
          ) {
            // The address is taken, by whom or what remains to be seen.
            const state = await this.settleCreation(projectId, next);
            const kept = state !== "saved" && state !== "lost";
            this.noteUnsaved(projectId, kept);
            this.announceTakenIn(projectId);
            if (state === "saved") return value;
            if (state !== "lost") throw error;
            throw takenAddress(projectId, data.projects[0]?.name);
          }
          this.noteUnsaved(projectId, true);
          if (isLockRefusal(error)) {
            this.refusals.set(projectId, refusals + 1);
            // Only this edit goes: others that are not saved yet stay.
            this.loaded.set(projectId, loaded);
            this.drop(projectId);
          } else if (!isUncertain(error)) this.loaded.delete(projectId);
          this.announceTakenIn(projectId);
          throw error;
        }
        next.stored = files;
        next.sent = [];
        next.atomic = [];
        this.noteUnsaved(projectId, false);
        this.announceTakenIn(projectId);
        if (this.unsaved.delete(projectId) && this.ownsCreated)
          this.invalidateList();
      } else {
        // The server has it all already, and maybe others' changes too.
        if (this.unsavedEdits.has(projectId))
          this.noteUnsaved(projectId, false);
        this.announceTakenIn(projectId);
      }
      const project = data.projects.find((p) => p.id === projectId);
      if (project !== undefined) {
        if (this.local.has(projectId)) this.local.set(projectId, project);
        if (this.list?.has(projectId) === true) {
          this.list.set(projectId, { ...this.list.get(projectId), ...project });
        }
      }
      return value;
    });
  }

  // ── Projects ─────────────────────────────────────────────────────────────

  /**
   * Whether the server holds a project at `projectId`: `live`, `trashed`
   * (database mode keeps a deleted project's address until it is restored
   * or deleted for good, answering 410) or `none`.
   */
  private async onServer(
    projectId: string,
  ): Promise<"live" | "trashed" | "none"> {
    const response = await this.fetchImpl(this.projectUrl(projectId), {
      headers: this.headers(),
      redirect: "manual",
      // The server marks its answers no-store; this also bypasses a 404/410
      // a browser cached before that was so.
      cache: "no-store",
    });
    // The old address of a project that moved away is free to take.
    if (response.status === 404 || isRedirect(response)) return "none";
    if (response.status === 410) return "trashed";
    if (!response.ok) {
      throw await this.httpError("Project lookup failed", response, projectId);
    }
    return "live";
  }

  /** Refuses `projectId` when a project here or on the server holds it. */
  private async claim(
    projectId: string,
    slug: string,
    name: string,
  ): Promise<void> {
    if (this.local.has(projectId)) {
      throw new DuplicateProjectError(slug, name);
    }
    const found = await this.onServer(projectId);
    if (found === "trashed") throw new TrashedProjectError(slug);
    if (found === "live") throw new DuplicateProjectError(slug, name);
  }

  // Creating and deleting a project announce themselves on the console, as
  // in VfsProjectStore: those are the moments where the user's data changes
  // shape.
  async createProject(
    name: string,
    { namespace, visibility = "public" }: CreateProjectOptions = {},
  ): Promise<Project> {
    const project = await this.enqueue(async () => {
      const slug = projectSlug(name); // throws InvalidProjectNameError
      const id = `${namespace ?? (await this.namespace())}/${slug}`;
      await this.claim(id, slug, name);
      const now = this.now();
      const created: Project = {
        id,
        name,
        createdAt: now,
        updatedAt: now,
        // Match the database defaults until the next project listing.
        ...(this.ownsCreated ? { role: "owner" as const, visibility } : {}),
      };
      this.unsaved.set(id, created);
      this.local.set(id, created);
      this.loaded.set(id, {
        data: { version: 1, projects: [created], nodes: [] },
        stored: [],
        version: null,
        sent: [],
        atomic: [],
        creation: generateId(),
      });
      return created;
    });
    console.log(
      `ServerProjectStore: created project "${project.name}" (${project.id})`,
    );
    return project;
  }

  renameProject(id: string, name: string): Promise<Project> {
    return this.enqueue(async () => {
      const slug = projectSlug(name); // throws InvalidProjectNameError
      await this.settleBeforeMove(id, slug);
      const unsaved = this.unsaved.get(id);
      const renamed =
        unsaved === undefined
          ? await this.renameOnServer(id, name, slug)
          : await this.renameUnsaved(unsaved, name, slug);
      this.moveCaches(id, renamed);
      if (unsaved === undefined && this.ownsCreated) this.invalidateList();
      return renamed;
    });
  }

  /**
   * Has a project whose first save got no answer known to be on the server or
   * not, since it is renamed in different places then.
   */
  private async settleBeforeMove(id: string, slug: string): Promise<void> {
    const held = this.loaded.get(id);
    if (!this.unsaved.has(id) || held === undefined || held.sent.length === 0)
      return;
    const state = await this.settleCreation(id, held);
    if (state === "lost") {
      this.noteUnsaved(id, false);
      this.announceTakenIn(id);
      throw takenAddress(id, held.data.projects[0]?.name);
    }
    if (state === "saved") this.noteUnsaved(id, false);
    // Its address stays, so it does not matter yet.
    if (state === "unknown" && slug !== projectParams(id).project)
      throw new Error(
        `The first save of "${id}" got no answer: rename it once the server can be reached`,
      );
  }

  /** `PATCH`es the project: the server moves its directory to the new slug. */
  private async renameOnServer(
    id: string,
    name: string,
    slug: string,
  ): Promise<Project> {
    const response = await this.fetchImpl(this.projectUrl(id), {
      method: "PATCH",
      headers: { "content-type": "application/json", ...this.headers() },
      body: JSON.stringify({ name }),
    });
    if (response.status === 409) {
      const body = (await responseJson(response.clone())) as {
        exists?: unknown;
        inTrash?: unknown;
      } | null;
      if (body?.inTrash === true) throw new TrashedProjectError(slug);
      if (typeof body?.exists === "string") {
        throw new DuplicateProjectError(slug, name);
      }
    }
    if (response.status === 400) throw new InvalidProjectNameError(name);
    if (response.status === 404) throw new Error(`No project with id "${id}"`);
    if (!response.ok) {
      throw await this.httpError("Project rename failed", response, id);
    }
    const project = parseProject(await responseJson(response));
    if (project === null) throw new Error("Project rename: malformed answer");
    return { ...project, name };
  }

  /** Renames a project the server has not seen yet, here only. */
  private async renameUnsaved(
    project: Project,
    name: string,
    slug: string,
  ): Promise<Project> {
    const id = `${projectParams(project.id).namespace}/${slug}`;
    if (id !== project.id) await this.claim(id, slug, name);
    this.unsaved.delete(project.id);
    const renamed: Project = { ...project, id, name, updatedAt: this.now() };
    this.unsaved.set(id, renamed);
    return renamed;
  }

  /** Re-keys everything held for `oldId` to `renamed`. */
  private moveCaches(oldId: string, renamed: Project): void {
    const loaded = this.loaded.get(oldId);
    const unresolved = this.unresolved.get(oldId);
    const outdated = this.outdatedReads.has(oldId);
    const edits = this.unsavedEdits.has(oldId);
    const unsaved = this.unsaved.get(renamed.id);
    this.forget(oldId);
    this.forget(renamed.id);
    if (unsaved !== undefined) this.unsaved.set(renamed.id, unsaved);
    if (loaded !== undefined) {
      this.loaded.set(renamed.id, readdressed(loaded, renamed));
      if (outdated) this.outdatedReads.add(renamed.id);
    }
    // Merged with what the server has when it is read, as at the old address.
    if (unresolved !== undefined)
      this.unresolved.set(renamed.id, readdressed(unresolved, renamed));
    if (edits) this.noteUnsaved(renamed.id, true);
    this.local.set(renamed.id, renamed);
  }

  /** See `ProjectStore.abandonProject`. */
  abandonProject(id: string): Promise<void> {
    return this.enqueue(async () => {
      // Saved, or someone else's by now: neither is this tab's to take back.
      if (!this.unsaved.has(id)) return;
      const held = this.loaded.get(id);
      if (held !== undefined && held.sent.length > 0) {
        try {
          const { exists, rejected, remote } = await this.reconcile(id, held);
          // It did land, and nobody has worked on it since.
          if (exists && rejected === null && remote.length === 0)
            await this.deleteOnServer(id);
        } catch (error) {
          // It stays there, if it is, with all its files.
          if (!isUncertain(error)) throw error;
        }
      }
      this.forget(id);
    });
  }

  private async deleteOnServer(id: string): Promise<void> {
    const response = await this.fetchImpl(this.projectUrl(id), {
      method: "DELETE",
      headers: this.headers(),
    });
    if (response.status === 404) {
      throw new Error(`No project with id "${id}"`);
    }
    if (!response.ok) {
      throw await this.httpError("Project delete failed", response, id);
    }
  }

  async deleteProject(id: string): Promise<void> {
    const name = await this.enqueue(async () => {
      const known =
        this.local.get(id) ??
        this.loaded.get(id)?.data.projects[0] ??
        this.list?.get(id);
      const held = this.loaded.get(id);
      if (!this.unsaved.has(id)) await this.deleteOnServer(id);
      else if (held !== undefined && held.sent.length > 0) {
        // Its first save may have landed, or someone else's did.
        const { exists, rejected } = await this.reconcile(id, held);
        if (exists && rejected === null) await this.deleteOnServer(id);
      }
      this.forget(id);
      return known?.name ?? id;
    });
    console.log(`ServerProjectStore: deleted project "${name}" (${id})`);
  }

  // ── Files ────────────────────────────────────────────────────────────────

  writeFiles(
    projectId: string,
    entries: { path: string; content?: string }[],
    since?: EditStart,
  ): Promise<void> {
    return this.mutateProject(
      projectId,
      (data) => ({
        data: ops.writeFiles(data, projectId, entries, this.now(), this.newId),
        value: undefined,
      }),
      since,
    );
  }

  replaceFiles(
    projectId: string,
    files: readonly ops.FileReplacement[],
    since?: EditStart,
  ): Promise<void> {
    return this.mutateProject(
      projectId,
      (data) => ({
        data: ops.replaceFiles(data, projectId, files, this.now(), this.newId),
        value: undefined,
      }),
      since,
      true,
    );
  }

  createFile(
    projectId: string,
    parentId: string | null,
    name: string,
    content: string,
    since?: EditStart,
  ): Promise<FsFile> {
    return this.mutateProject(
      projectId,
      (data) => {
        const result = ops.createFile(
          data,
          this.newId(),
          projectId,
          parentId,
          name,
          content,
          this.now(),
        );
        return { data: result.data, value: result.file };
      },
      since,
    );
  }

  createDirectory(
    projectId: string,
    parentId: string | null,
    name: string,
    since?: EditStart,
  ): Promise<FsDirectory> {
    return this.mutateProject(
      projectId,
      (data) => {
        const result = ops.createDirectory(
          data,
          this.newId(),
          projectId,
          parentId,
          name,
          this.now(),
        );
        return { data: result.data, value: result.directory };
      },
      since,
    );
  }

  updateFileContent(
    projectId: string,
    fileId: string,
    content: string,
    since?: EditStart,
  ): Promise<void> {
    return this.mutateProject(
      projectId,
      (data) => ({
        data: ops.updateFileContent(
          data,
          projectId,
          fileId,
          content,
          this.now(),
        ),
        value: undefined,
      }),
      since,
    );
  }

  renameNode(
    projectId: string,
    nodeId: string,
    name: string,
    since?: EditStart,
  ): Promise<void> {
    return this.mutateProject(
      projectId,
      (data) => ({
        data: ops.renameNode(data, projectId, nodeId, name, this.now()),
        value: undefined,
      }),
      since,
    );
  }

  moveNode(
    projectId: string,
    nodeId: string,
    newParentId: string | null,
    since?: EditStart,
  ): Promise<void> {
    return this.mutateProject(
      projectId,
      (data) => ({
        data: ops.moveNode(data, projectId, nodeId, newParentId, this.now()),
        value: undefined,
      }),
      since,
    );
  }

  deleteNode(
    projectId: string,
    nodeId: string,
    since?: EditStart,
  ): Promise<void> {
    return this.mutateProject(
      projectId,
      (data) => ({
        data: ops.deleteNode(data, projectId, nodeId, this.now()),
        value: undefined,
      }),
      since,
    );
  }
}
