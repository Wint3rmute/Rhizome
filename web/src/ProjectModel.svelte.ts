// The compiled state of one open project, shared by every surface inside the
// projects/[namespace]/[project] layout: the pages (Overview, Code, Inventory,
// Modeling, DiagramViewer) and the bottom DiagnosticsStatusBar. A single
// instance is created per project scope and handed down with
// `getProjectModel()` / `setProjectModel()` (see ProjectModelProvider.svelte),
// so the bar and the page always describe the same compile.
//
// Before this, every surface opened the project's filesystem, read the
// sources, and called `compile_system` itself (and re-read after each
// mutation), which let the bar's snapshot drift from the live page and let
// one caller (Inventory) forget the warning level entirely. Funnelling that
// through one object removes both classes of bug and the per-page plumbing.
//
// It deliberately does NOT own project metadata (that stays in
// ProjectState.svelte, which Navbar — outside this context tree — still
// reads) nor diagram layouts/docs (pages read those from `fs` themselves).
import { createContext, untrack } from "svelte";
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import {
  skipped_validators,
  validator_warnings,
  type CompileResultJS,
  type DiagnosticJS,
} from "rhizome";
import type { RawModelPayload } from "./modelView";
import { getWarningLevel } from "./WarningLevelState.svelte";
import { projectLock, type ProjectLock } from "./collab/projectLock.svelte";
import { projectPin } from "./history/pin.svelte";
import { projectStore } from "./ProjectState.svelte";
import {
  compile_system,
  parse_flow,
  type FlowDefinition,
} from "./rhizome_wasm_wrapper";
import {
  flowIdOfPath,
  isFlowSource,
  isValidatorSource,
  isViewSource,
  PROJECT_MARKER,
  readProject,
  type Source,
} from "./vfs/compile";
import { openProjectFs, type ProjectFs } from "./vfs/fs";
import { projectSlugOf } from "./vfs/projectId";
import type { ProjectStore } from "./vfs/store";
import type { ScriptJob } from "./scripts/scriptWorker";

/** First delay before a reload that failed is tried again; doubles up to
 * `RELOAD_RETRY_MAX_MS`. */
export const RELOAD_RETRY_MS = 1_000;
const RELOAD_RETRY_MAX_MS = 15_000;
/** How long the project must stay as it is before its validators run: starting
 * the engine takes much longer than compiling. */
export const VALIDATE_DELAY_MS = 400;
/** How many of its validators run. The same number as in
 * `crates/rhizome-core/src/script/validators.rs`. */
export const MAX_VALIDATORS = 100;
const NONE: readonly DiagnosticJS[] = [];

/** A `flows/*.hcl` file that does not parse. */
export interface BrokenFlow {
  /** The Flow's id: the file name without `.hcl`. */
  id: string;
  /** The file's path in the project. */
  path: string;
}

/**
 * What a page that keeps project state of its own beside the model (an editor
 * buffer, a canvas) does when someone else changed the project.
 */
export interface ProjectFollower {
  /** Whether the project must not change under the page now (an open dialog,
   * a drag). Read reactively: the reload happens once no page is busy. */
  busy?(): boolean;
  /** Drops what the page has waiting to be written: it was composed on the
   * state about to be replaced. */
  before?(): void;
  /** Reads the page's own state again, after the model. */
  after?(): Promise<void> | void;
}

/** What the editor holds in place of a file that is being edited. */
interface Draft {
  content: string;
  /** Whether it is stored by now, so that what is read next has it. */
  saved: boolean;
}

export class ProjectModel {
  /** The project this model is bound to; null before `open`. */
  projectId = $state<string | null>(null);
  /** The project's filesystem facade, or null before `open`. */
  fs = $state<ProjectFs | null>(null);
  /** True once the first read for the current project has settled. */
  ready = $state(false);

  // Sources as persisted in the VFS, and an overlay of not-yet-persisted
  // editor buffers (the Code page writes on a debounce, but its stats must
  // update per keystroke). `sources` exposes the merged view.
  private persisted = $state<Source[]>([]);
  private persistedScripts = $state<Source[]>([]);
  private drafts = new SvelteMap<string, Draft>();

  /** The project-wide strictness preset; changing it recompiles. */
  warningLevel = $derived(getWarningLevel());

  sources = $derived(this.withDrafts(this.persisted));

  /** The project's scripts and the files they can import. Not `sources`: the
   * compiler does not read them. */
  scripts = $derived(this.withDrafts(this.persistedScripts));

  private withDrafts(sources: Source[]): Source[] {
    if (this.drafts.size === 0) return sources;
    return sources.map((source) => {
      const draft = this.drafts.get(source.filename);
      return draft === undefined
        ? source
        : { ...source, content: draft.content };
    });
  }

  output = $derived.by((): CompileResultJS | null => {
    try {
      return compile_system(this.sources, this.warningLevel);
    } catch {
      // A crashed compile leaves `model` undefined, like a failed parse.
      return null;
    }
  });

  /** What the project's validators found (`validate`), a moment later than the
   * compiler's own diagnostics. */
  private validatorWarnings = $state.raw(NONE);

  model = $derived(this.output?.model());
  private compilerDiagnostics = $derived(this.output?.diagnostics() ?? []);
  diagnostics = $derived([
    ...this.compilerDiagnostics,
    ...this.validatorWarnings,
  ]);
  errors = $derived(this.diagnostics.filter((d) => d.level === "Error"));
  warnings = $derived(this.diagnostics.filter((d) => d.level !== "Error"));
  components = $derived(this.model?.components() ?? []);
  connections = $derived(this.model?.connections() ?? []);
  systems = $derived(this.model?.systems() ?? []);
  score = $derived(this.model?.score());
  raw = $derived(
    this.model === undefined
      ? undefined
      : (this.model.to_js() as RawModelPayload),
  );

  /** Flow files discovered in `flows/*.hcl` project sources, split into the
   * ones that parse (each with the file name as its id, `label`) and the ones
   * that do not. A malformed Flow file must never hide the model or the other
   * Flows: the compiler reports it as a diagnostic, and `brokenFlows` lists
   * it so the Flows page can show it. */
  private flowFiles = $derived.by(() => {
    const flows: FlowDefinition[] = [];
    const broken: BrokenFlow[] = [];
    for (const source of this.sources) {
      if (!isFlowSource(source.filename)) continue;
      const id = flowIdOfPath(source.filename);
      try {
        flows.push(parse_flow(source.content, id));
      } catch {
        broken.push({ id, path: source.filename });
      }
    }
    return { flows, broken };
  });

  /** Parsed Flows, each with the file name as its id (`label`). */
  flows = $derived(this.flowFiles.flows);

  /** Flow files that fail to parse, to be fixed in the Code page. */
  brokenFlows = $derived(this.flowFiles.broken);

  private openedFor: string | null = null;

  // ── Following changes made elsewhere ─────────────────────────────────────
  //
  // The model is what every page shows, so it follows the live state for all
  // of them: a change heard on Overview is there when Modeling opens.

  /** The `ProjectLock.remoteChanges` the sources include. */
  private applied = $state(0);
  /** Whether the version the sources came with was compared with the first
   * one the live state told: a save may have gone in between. */
  private compared = $state(false);
  /** The last read failed, so the sources are older than they should be. */
  private stale = $state(false);
  /** Counts reads, so an older one never replaces a newer one's result. */
  private reads = 0;
  private shown = 0;
  /** The project being caught up with, if any. */
  private catching: string | null = null;
  private followers = new SvelteSet<ProjectFollower>();
  private busy = $derived(
    [...this.followers].some((follower) => follower.busy?.() ?? false),
  );

  constructor(
    private readonly store: ProjectStore = projectStore,
    private readonly lock: ProjectLock = projectLock,
  ) {}

  /** Has `follower` take part in reloads until the returned function runs. */
  addFollower(follower: ProjectFollower): () => void {
    this.followers.add(follower);
    return () => {
      this.followers.delete(follower);
    };
  }

  /** Whether the live state knows of a change the sources do not include. */
  private behind(): boolean {
    const id = this.projectId;
    if (id === null || !this.ready || id !== this.lock.projectId) return false;
    // A past state does not change.
    if (projectPin.pin !== null) return false;
    if (this.stale || this.applied !== this.lock.remoteChanges) return true;
    const version = this.lock.version;
    if (this.compared || version === null) return false;
    const read = this.store.version?.(id) ?? null;
    return read !== null && read !== version;
  }

  /**
   * Reads the project again when it changed elsewhere, and has the pages do
   * the same. Runs until the sources include every change known; a read that
   * fails is retried. Editors are read-only meanwhile, since what they hold
   * is based on the old state. Call it from an effect: it reads what it
   * depends on before it does anything.
   */
  async catchUp(): Promise<void> {
    const id = this.projectId;
    const behind = this.behind();
    if (id === null || this.busy || this.catching === id) return;
    if (!behind) {
      if (this.ready && this.lock.version !== null) this.compared = true;
      return;
    }
    this.catching = id;
    try {
      // Untracked: the caller's effect must not follow what the pages read.
      await untrack(() =>
        this.lock.whileRecovering(() => this.catchUpWith(id)),
      );
    } finally {
      // Another project may have been opened, and have its own by now.
      if (this.catching === id) this.catching = null;
    }
  }

  private async catchUpWith(id: string): Promise<void> {
    let delay = RELOAD_RETRY_MS;
    const open = (): boolean => this.openedFor === id;
    while (open() && this.behind() && !this.busy) {
      const changes = this.lock.remoteChanges;
      for (const follower of this.followers) follower.before?.();
      this.store.invalidate();
      if (await this.reload()) {
        if (!open()) return;
        this.applied = changes;
        this.compared = true;
        delay = RELOAD_RETRY_MS;
        await Promise.all(
          [...this.followers].map(async (follower) => {
            await follower.after?.();
          }),
        );
      } else {
        const wait = delay;
        await new Promise((resolve) => setTimeout(resolve, wait));
        delay = Math.min(delay * 2, RELOAD_RETRY_MAX_MS);
      }
    }
  }

  /** Whether there is a model and it compiles. Errors in views and Flows leave
   * it as it is, so scripts can still run on it. */
  private modelCompiles = $derived(
    this.model !== undefined &&
      this.sources.some(({ filename }) => filename === PROJECT_MARKER) &&
      !this.compilerDiagnostics.some(
        ({ level, file = "" }) =>
          level === "Error" && !isViewSource(file) && !isFlowSource(file),
      ),
  );

  /**
   * Runs the project's validators once it has not changed for a moment, and
   * adds what they find to `diagnostics`. Until then, what they found before
   * stays. Call it from an effect: it reads what it depends on before it does
   * anything, and returns how to stop it.
   */
  validate(): (() => void) | undefined {
    const paths = this.scripts
      .map(({ filename }) => filename)
      .filter(isValidatorSource)
      .sort();
    const name = projectSlugOf(this.projectId ?? "");
    const sources = [...this.sources, ...this.scripts];
    if (paths.length === 0 || !this.modelCompiles) {
      this.validatorWarnings = NONE;
      return undefined;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const copy = $state.snapshot(sources);
      const job = { name, sources: copy, paths, validators: true };
      void this.runValidators(job, abort.signal);
    }, VALIDATE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }

  private async runValidators(
    job: ScriptJob,
    signal: AbortSignal,
  ): Promise<void> {
    const { paths } = job;
    try {
      // Loaded here: most projects have no validators.
      const { runInWorker } = await import("./scripts/runScript");
      const first = { ...job, paths: paths.slice(0, MAX_VALIDATORS) };
      const runs = await runInWorker(first, signal);
      if (signal.aborted) return;
      this.validatorWarnings = [
        ...runs.flatMap((run, index) =>
          validator_warnings(paths[index] ?? "", run),
        ),
        ...skipped_validators(paths.slice(runs.length)),
      ];
    } catch (error) {
      if (!signal.aborted) console.warn("The validators did not run", error);
    }
  }

  /** Binds to `id` and loads its sources; a no-op if already open. */
  async open(id: string | null): Promise<void> {
    if (id === this.openedFor) return;
    this.openedFor = id;
    this.projectId = id;
    this.drafts.clear();
    if (id === null) {
      this.fs = null;
      this.persisted = [];
      this.persistedScripts = [];
      this.ready = true;
      return;
    }
    this.ready = false;
    this.fs = openProjectFs(this.store, id);
    this.persisted = [];
    this.persistedScripts = [];
    this.applied = this.lock.remoteChanges;
    this.compared = false;
    await this.reload();
    if (this.openedFor === id) this.ready = true;
  }

  /**
   * Re-reads the persisted sources (after a mutation); drafts that are not
   * saved yet are kept. Answers whether it could: when not, the sources stay as
   * they are, or as this tab's unsaved edits made them, and are read again
   * later (`catchUp`).
   */
  async reload(): Promise<boolean> {
    const id = this.projectId;
    const fs = this.fs;
    if (id === null || fs === null) return true;
    this.reads += 1;
    const read = this.reads;
    const saved = [...this.drafts].filter(([, draft]) => draft.saved);
    let loaded: Awaited<ReturnType<typeof readProject>> | null = null;
    try {
      loaded = await readProject(fs);
    } catch (error) {
      console.warn(`ProjectModel: cannot read "${id}"`, error);
    }
    // The project was switched, or a read that started later already answered.
    if (this.fs !== fs || read < this.shown) return loaded !== null;
    if (loaded === null) {
      this.stale = true;
      return false;
    }
    this.shown = read;
    this.persisted = loaded.sources;
    this.persistedScripts = loaded.scripts;
    // Someone may have changed or replaced these files since. A draft that was
    // edited again meanwhile is another one.
    for (const [filename, draft] of saved) {
      if (this.drafts.get(filename) === draft) this.drafts.delete(filename);
    }
    // This tab's unsaved edits are shown, but not what changed elsewhere.
    this.stale = this.store.outdated?.(id) ?? false;
    return !this.stale;
  }

  /** Overlays an in-editor buffer over the persisted source with that name,
   * until it is saved and the project read again. */
  setDraft(filename: string, content: string): void {
    this.drafts.set(filename, { content, saved: false });
  }

  /** Tells that `content` was stored as `filename`. */
  draftSaved(filename: string, content: string): void {
    const draft = this.drafts.get(filename);
    if (draft?.content === content) draft.saved = true;
  }

  /** Drops the draft of the file `path`, or of every file in the folder. */
  clearDraft(path: string): void {
    for (const filename of [...this.drafts.keys()]) {
      if (filename === path || filename.startsWith(`${path}/`))
        this.drafts.delete(filename);
    }
  }
}

// `createContext` needs Svelte ≥ 5.40. Reading it outside a provider throws,
// which is the point: a component that needs the model must be under
// ProjectModelProvider (the projects layout provides it, and Storybook's
// global decorator provides it for page stories).
export const [getProjectModel, setProjectModel] = createContext<ProjectModel>();
