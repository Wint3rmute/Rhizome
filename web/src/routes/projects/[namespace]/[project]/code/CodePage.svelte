<script lang="ts">
  import { projectParams, projectSlugOf } from "../../../../../vfs/projectId";
  import { dialogState } from "../../../../../DialogState.svelte";
  import { toastState } from "../../../../../ToastState.svelte";
  import PanelHeader from "../../../../../components/PanelHeader.svelte";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { page } from "$app/state";
  import type * as monaco from "monaco-editor";
  import { onDestroy, tick, untrack } from "svelte";
  import MonacoEditor from "../../../../../components/MonacoEditor.svelte";
  import { parseLineParam } from "../../../../../components/diagnosticLocation";
  import { diagnosticsToMarkers } from "../../../../../diagnosticMarkers";
  import {
    handleLockLost,
    projectLock,
  } from "../../../../../collab/projectLock.svelte";
  import { createDebounced } from "../../../../../debounce";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import { projectStore } from "../../../../../ProjectState.svelte";
  import {
    type Dirent,
    openProjectFs,
    type ProjectFs,
  } from "../../../../../vfs/fs";
  import { TOUR_TARGETS } from "../../../../../tour/tourTargets";
  import Pane from "../../../../../components/modular_ui/Pane.svelte";
  import Splitter from "../../../../../components/modular_ui/Splitter.svelte";
  import {
    BOTTOM_BAR_HEIGHT_FRACTION,
    SIDE_PANEL_WIDTH_FRACTION,
    viewportCap,
  } from "../../../../../components/modular_ui/viewport";
  import FileTree from "./FileTree.svelte";
  import {
    codePanes,
    OUTPUT_MAX_HEIGHT,
    OUTPUT_MIN_HEIGHT,
    outputPanel,
  } from "./panes";
  import { isLockRefusal } from "../../../../../vfs/vfsStore";
  import {
    isProjectSource,
    isScriptModule,
    isScriptSource,
    isValidatorSource,
    PROJECT_MARKER,
  } from "../../../../../vfs/compile";
  import Icon from "../../../../../components/Icon.svelte";
  import Kbd from "../../../../../components/Kbd.svelte";
  import { builtin, ICON_STROKE_EMPHASIS } from "../../../../../iconHelper";
  import {
    setScriptModules,
    setUpScriptEditing,
  } from "../../../../../scripts/monacoScripts";
  import { runInWorker } from "../../../../../scripts/runScript";
  import ScriptOutput from "../../../../../scripts/ScriptOutput.svelte";
  import { ScriptRunner } from "../../../../../scripts/ScriptRunner.svelte";
  import {
    ariaKeyShortcuts,
    handleShortcut,
    isDialogOpen,
    isTypingTarget,
  } from "../../../../../shortcuts/registry";
  import { SvelteURLSearchParams } from "svelte/reactivity";
  import MonacoDiffEditor from "../../../../../components/MonacoDiffEditor.svelte";
  import {
    comparePinFromSearch,
    HistoryClient,
    type PastFiles,
  } from "../../../../../history/history";

  let {
    projectId,
  }: {
    projectId: string;
  } = $props();

  // Modular workspace layout: the file sidebar's width and hidden flag in one
  // serializable store, persisted across reloads.
  let layout = $state(codePanes.read());

  $effect(() => {
    codePanes.write(layout);
  });

  let fs = $derived(openProjectFs(projectStore, projectId));

  // Compiled model is shared with the status bar and the other pages; this
  // page contributes the open editor's buffer as a draft so the shared model
  // (and thus the bar) reflects unsaved keystrokes, while the debounced write
  // persists them.
  const projectModel = getProjectModel();

  // Someone else holding the project turns this page read-only: the editor
  // stops accepting input, the file tree hides its mutating buttons, and
  // writes refuse up front.
  const readonly = $derived(projectLock.readonly);

  let entries = $state<Dirent[]>([]);
  let selectedPath = $state<string | null>(null);
  let loadedProjectId: string | null = null;

  async function refreshEntries(): Promise<void> {
    entries = await fs.readdir(".", { recursive: true });
  }

  // Picks a sensible default file to open: the `?file=` query param (used by
  // the modeling inspector's "Open documentation" button) wins when it names
  // a real file, else the project marker "main.hcl" (always present for
  // projects created via ProjectState.svelte's createProjectWithMainFile),
  // else the first ".hcl" file found, or `null` if the project has no source
  // files at all yet.
  function firstHclPath(): string | null {
    const requested = page.url.searchParams.get("file");
    if (
      requested !== null &&
      entries.some((e) => e.isFile() && e.path === requested)
    ) {
      return requested;
    }
    return (
      entries.find((e) => e.isFile() && e.path === PROJECT_MARKER)?.path ??
      entries.find((e) => e.isFile() && e.name.endsWith(".hcl"))?.path ??
      null
    );
  }

  // (Re)loads the whole tree once per project, when the project first
  // becomes available or changes identity (e.g. after switching projects).
  $effect(() => {
    const id = projectId;
    if (id === loadedProjectId) return;
    loadedProjectId = id;
    selectedPath = null;
    void refreshEntries().then(() => {
      selectedPath = firstHclPath();
    });
  });

  // A navigation that names a file while this page is already mounted (the
  // palette does this from Code) must select it. Only `page` is tracked: the
  // listing and the selection are read untracked, so a refresh after a
  // create/rename/delete does not snap the selection back to the URL's file.
  $effect(() => {
    const requested = page.url.searchParams.get("file");
    if (requested === null) return;
    untrack(() => {
      if (entries.some((e) => e.isFile() && e.path === requested)) {
        selectedPath = requested;
      }
    });
  });

  let content = $state("");

  // `?compareRevision=<n>` or `?compareBaseline=<slug>` (from the History
  // page): the editor turns into a diff of each file against that state,
  // on the left, and the page shown (the latest or a pinned revision), on
  // the right.
  let comparePin = $derived(comparePinFromSearch(page.url.searchParams));
  let compared = $state<PastFiles | null>(null);
  let compareFailed = $state(false);
  let comparedContents = $derived(
    new Map(
      (compared?.files ?? []).flatMap((file) =>
        file.content === undefined ? [] : [[file.path, file.content] as const],
      ),
    ),
  );
  // The files that differ between the two states; `removed` ones exist
  // only on the left.
  let differing = $state<{ path: string; removed: boolean }[]>([]);

  $effect(() => {
    const pin = comparePin;
    const id = projectId;
    compared = null;
    compareFailed = false;
    if (pin === null) return;
    let cancelled = false;
    new HistoryClient()
      .filesAt(id, pin)
      .then((files) => {
        if (!cancelled) compared = files;
      })
      .catch(() => {
        if (!cancelled) compareFailed = true;
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const before = comparedContents;
    const files = entries.filter((entry) => entry.isFile());
    if (compared === null) {
      differing = [];
      return;
    }
    let cancelled = false;
    void fs.readFiles().then((now) => {
      if (cancelled) return;
      const text = new Map(now.map((file) => [file.path, file.content]));
      const paths = files
        .map((entry) => entry.path)
        .filter((path) => text.get(path) !== before.get(path));
      const here = new Set(files.map((entry) => entry.path));
      const removed = [...before.keys()].filter((path) => !here.has(path));
      differing = [
        ...paths.map((path) => ({ path, removed: false })),
        ...removed.map((path) => ({ path, removed: true })),
      ].sort((a, b) => a.path.localeCompare(b.path));
    });
    return () => {
      cancelled = true;
    };
  });

  /** The page without the comparison. */
  let stopComparingHref = $derived.by(() => {
    const search = new SvelteURLSearchParams(page.url.search);
    search.delete("compareRevision");
    search.delete("compareBaseline");
    const query = search.toString();
    return `${page.url.pathname}${query === "" ? "" : `?${query}`}` as ResolvedPathname;
  });

  /** What the left side shows, in words. */
  let comparedName = $derived(
    comparePin === null
      ? ""
      : comparePin.kind === "revision"
        ? `revision ${String(comparePin.revision)}`
        : `baseline ${compared?.baseline?.name ?? comparePin.slug}`,
  );
  // State (not a plain binding): the Problems panel and the markers read
  // it reactively, so file switches must propagate to them.
  let loadedPath = $state<string | null>(null);
  let lastWrittenContent = "";
  let fileLoaded = $state(false);

  // Runs when a debounced write or file-tree op is refused:
  // drops the write still waiting and the editor draft (both were made on
  // the old text, and neither was persisted), reloads the shared
  // model and the tree, resets the editor to the file on disk, and tells
  // the user who holds the project.
  async function handleCodeLockLost(): Promise<void> {
    scheduleFileWrite.cancel();
    if (loadedPath !== null) projectModel.clearDraft(loadedPath);
    await handleLockLost(async () => {
      await projectModel.reload();
      await refreshEntries();
      if (loadedPath !== null) {
        const fresh = await fs.readFile(loadedPath).catch(() => "");
        content = fresh;
        lastWrittenContent = fresh;
      }
    });
  }

  // Every write persists the whole VFS blob, so writing on every keystroke
  // turned a typed sentence into one full-blob transfer per character. The
  // first keystroke of a burst writes immediately (leading edge) so the
  // upload — and with it the project lock — happens at once; the rest of the
  // burst still coalesces into one trailing write. The `fs` handle
  // and the content are captured per call, so the write that finally runs
  // targets the file that was open when the burst started, with its newest text.
  const WRITE_DEBOUNCE_MS = 700;
  const scheduleFileWrite = createDebounced(
    (file: ProjectFs, path: string, text: string) => {
      void file
        .writeFile(path, text)
        .then(() => {
          projectModel.draftSaved(path, text);
          // The lock badge only refreshes on poll: re-read now so holding
          // the project shows promptly instead of up to one poll late.
          // Skipped while already holding (the live socket renews the lease).
          if (!projectLock.holding) void projectLock.refresh();
        })
        .catch((error: unknown) => {
          if (isLockRefusal(error)) void handleCodeLockLost();
        });
    },
    WRITE_DEBOUNCE_MS,
    { leading: true },
  );

  // Someone else changed the project: drops at most one debounce window of
  // typing (cancel, never flush: the queued text was composed against the old
  // state and would destroy the remote edit), then re-reads the tree and the
  // open file. A file missing after the reload clears the selection.
  $effect(() =>
    projectModel.addFollower({
      before() {
        scheduleFileWrite.cancel();
        if (loadedPath !== null) projectModel.clearDraft(loadedPath);
      },
      async after() {
        const idAtStart = projectId;
        const pathAtStart = loadedPath;
        await refreshEntries();
        if (projectId !== idAtStart || pathAtStart === null) return;
        const fresh = await fs.readFile(pathAtStart).catch(() => null);
        if (loadedPath !== pathAtStart) return;
        if (fresh === null) {
          selectedPath = null;
          return;
        }
        content = fresh;
        lastWrittenContent = fresh;
      },
    }),
  );

  // Loads the selected file's content into the editor whenever the
  // selection changes identity. Missing files fall back to empty content
  // rather than erroring.
  $effect(() => {
    const path = selectedPath;
    if (path === loadedPath) return;
    // Switching files must not swallow the tail of the previous one: its
    // pending write lands here, while we still know which file it belongs to
    // (flushing later — after the switch — would write it to the new file's
    // sibling, or resurrect a file that is about to be renamed/deleted).
    scheduleFileWrite.flush();
    loadedPath = path;
    fileLoaded = false;
    if (path === null) {
      content = "";
      lastWrittenContent = "";
      fileLoaded = true;
      return;
    }
    void fs
      .readFile(path)
      .catch(() => "")
      .then((loaded) => {
        if (loadedPath === path) {
          content = loaded;
          lastWrittenContent = loaded;
          fileLoaded = true;
        }
      });
  });

  // A `?line=` (a diagnostic's `file:line` link in the status bar) puts the
  // cursor on that line once the URL's file is the one in the editor, and
  // scrolls it near the top, clear of the diagnostics panel that floats over
  // the bottom of the page. The param is then dropped from the URL, so
  // following the same link again is a fresh navigation that jumps again.
  let editor = $state<monaco.editor.IStandaloneCodeEditor | undefined>();
  let pendingLine = $state<number | null>(null);

  // Whole-line squiggles for the open file (v0: no columns yet). Tracks the
  // shared compile, so unsaved keystrokes (via the draft overlay) update
  // markers per keystroke without an extra compile.
  const markers = $derived.by(() => {
    if (loadedPath === null) return [];
    // Measured in the page's text, not the editor's: the diagnostics can be
    // here before the file is, and the widths have to follow once it is.
    const lines = content.split(/\r\n|\r|\n/);
    return diagnosticsToMarkers(
      projectModel.diagnostics,
      loadedPath,
      (line) => lines[line - 1]?.length,
    );
  });

  // Hover for a marker line: the diagnostic message plus its reference doc.
  // Reads the live markers, so the editor never rebuilds for a new closure.
  function hoverForLine(lineNumber: number): { value: string }[] | undefined {
    const marker = markers.find((m) => m.startLineNumber === lineNumber);
    if (!marker) return undefined;
    return [{ value: marker.hover }];
  }

  $effect(() => {
    const line = parseLineParam(page.url.searchParams.get("line"));
    if (line !== null) pendingLine = line;
  });

  $effect(() => {
    const line = pendingLine;
    const target = editor;
    if (line === null || target === undefined || !fileLoaded) return;
    const requested = page.url.searchParams.get("file") ?? selectedPath;
    // Wait for the selection effect to switch to the URL's file and for the
    // load effect to put that file's text in the editor.
    if (selectedPath !== requested || loadedPath !== selectedPath) return;
    pendingLine = null;
    // `tick` lets the editor pick up the freshly loaded `content` first.
    void tick().then(() => revealLine(target, line));
  });

  function revealLine(
    target: monaco.editor.IStandaloneCodeEditor,
    line: number,
  ): void {
    const model = target.getModel();
    if (model === null) return;
    const lineNumber = Math.min(line, model.getLineCount());
    const column = model.getLineFirstNonWhitespaceColumn(lineNumber) || 1;
    target.setPosition({ lineNumber, column });
    target.revealLineNearTop(lineNumber);
    target.focus();
    // Drop `?line=` so the same diagnostic link jumps again. `goto` with
    // shallow routing replaces the deprecated `replaceState`: no reload, just
    // the URL and history entry.
    const params = new SvelteURLSearchParams(page.url.search);
    params.delete("line");
    const base = resolve(
      "/projects/[namespace]/[project]/code",
      projectParams(projectId),
    );
    const query = params.toString();
    const targetUrl = (
      query === "" ? base : `${base}?${query}`
    ) as ResolvedPathname;
    void goto(targetUrl, {
      state: page.state,
      shallow: true,
      replace: true,
    });
  }

  // Navigating away (or otherwise unmounting) is the other way a pending write
  // could be lost, and the last chance to flush it: the debounce timer is not
  // tied to the component's lifetime.
  onDestroy(() => scheduleFileWrite.flush());

  // …and a full document unload (a reload, a closed tab) never runs that
  // teardown at all — the timer dies with the document, taking the tail of the
  // last burst with it. `pagehide` is the one hook that fires on the way out of
  // *any* navigation, including reloads, and the write it starts resolves
  // within the microtask drain that follows the handler, before the new document
  // reads the store.
  function flushFileWrite(): void {
    scheduleFileWrite.flush();
  }

  // Writes edits back to the store. Comparing against `lastWrittenContent`
  // (rather than re-reading the file, which would need an extra round
  // trip) means this only ever fires for an actual edit, never for the
  // load effect's own initial assignment above. `lastWrittenContent` is updated
  // optimistically, before the debounced write actually lands — it answers
  // "is the editor's text already accounted for", not "is it on disk yet".
  $effect(() => {
    const file = fs;
    if (readonly) return;
    if (fileLoaded && loadedPath !== null && content !== lastWrittenContent) {
      lastWrittenContent = content;
      // Reflect the edit in the shared model immediately, before the debounced
      // write lands, so stats and the status bar track the editor per keystroke.
      projectModel.setDraft(loadedPath, content);
      scheduleFileWrite(file, loadedPath, content);
    }
  });

  // ── Scripts ───────────────────────────────────────────────────────────────

  let language = $derived(
    selectedPath?.endsWith(".md")
      ? "markdown"
      : selectedPath?.endsWith(".js")
        ? "javascript"
        : "hcl",
  );
  $effect.pre(() => {
    if (language === "javascript") setUpScriptEditing();
  });
  $effect(() => {
    // Again when another file opens or files come and go.
    void [entries, loadedPath];
    if (language !== "javascript") return;
    void fs.readFiles("scripts").then((files) => {
      setScriptModules(
        files
          .filter(({ path }) => isScriptModule(path))
          .map(({ path, content: saved }) => ({
            filename: path,
            content: saved,
          })),
      );
    });
  });

  /** What a new script starts with. */
  const NEW_SCRIPT = `// Checks the model with report.error() and report.warning(), or generates
// files from it with output.file().
for (const instance of project.instances) {
  console.log(\`\${instance.path}: \${instance.fullName}\`);
}
`;

  /** What a new validator starts with. */
  const NEW_VALIDATOR = `// Runs whenever the project compiles. What it reports is a warning.
for (const instance of project.instances) {
  if (instance.tags.length === 0) {
    report.error(\`\${instance} has no tags\`, instance);
  }
}
`;

  /** What the new file `path` starts with. */
  function startOf(path: string): string {
    if (isValidatorSource(path)) return NEW_VALIDATOR;
    return isScriptSource(path) ? NEW_SCRIPT : "";
  }

  const runner = new ScriptRunner();
  onDestroy(() => runner.close());
  $effect(() => {
    void projectId;
    untrack(() => runner.close());
  });

  let output = $state(outputPanel.read());
  $effect(() => {
    outputPanel.write(output);
  });

  /** The files a script works with, the open one as it is in the editor. */
  async function scriptSources(): Promise<
    { filename: string; content: string }[]
  > {
    const files = await fs.readFiles();
    return files
      .filter(({ path }) => isProjectSource(path) || isScriptModule(path))
      .map(({ path, content: saved }) => ({
        filename: path,
        content: path === loadedPath ? content : saved,
      }));
  }

  function runScript(path: string): void {
    void runner.start(path, async (signal) => {
      const name = projectSlugOf(projectId);
      const sources = await scriptSources();
      const job = { name, sources, paths: [path], validators: false };
      const [run] = await runInWorker(job, signal);
      if (run === undefined) throw new Error("The script did not run");
      return run;
    });
  }

  let openScript = $derived(
    selectedPath !== null && comparePin === null && isScriptSource(selectedPath)
      ? selectedPath
      : null,
  );

  // On the capture phase, ahead of Monaco, which adds a line with the same key.
  function handleRunKey(event: KeyboardEvent): void {
    const path = openScript;
    if (path === null) return;
    const context = {
      typing: isTypingTarget(event.target),
      dialogOpen: isDialogOpen(),
      readonly,
      selection: { nodes: 0, notes: 0, primaryNode: false },
    };
    const handled = handleShortcut(event, "code", context, {
      "code.run-script": () => {
        if (!event.repeat) runScript(path);
      },
    });
    if (handled) event.stopPropagation();
  }

  function reportError(error: unknown): void {
    toastState.show(
      error instanceof Error ? error.message : String(error),
      "error",
    );
  }

  // Strips leading/trailing slashes and rejects anything containing "/" or
  // only whitespace — prompt() collects a bare name (a new path segment),
  // never a nested path, so a stray "/" almost certainly means the user
  // meant something a plain rename/create dialog can't express here.
  function sanitizeSegmentName(name: string): string | null {
    const trimmed = name.trim();
    if (trimmed === "" || trimmed.includes("/")) return null;
    return trimmed;
  }

  function joinPath(parentPath: string, name: string): string {
    return parentPath ? `${parentPath}/${name}` : name;
  }

  async function handleCreateFile(parentPath: string): Promise<void> {
    const name = sanitizeSegmentName(
      (await dialogState.prompt({
        title: "New file",
        label: "File name",
        initial: isScriptModule(`${parentPath}/untitled.js`)
          ? "untitled.js"
          : "untitled.hcl",
        confirmLabel: "Create file",
      })) ?? "",
    );
    if (name === null) return;
    const path = joinPath(parentPath, name);
    try {
      await fs.writeFile(path, startOf(path));
      await refreshEntries();
      await projectModel.reload();
      selectedPath = path;
    } catch (error) {
      if (isLockRefusal(error)) {
        await handleCodeLockLost();
        return;
      }
      reportError(error);
    }
  }

  async function handleCreateDirectory(parentPath: string): Promise<void> {
    const name = sanitizeSegmentName(
      (await dialogState.prompt({
        title: "New folder",
        label: "Folder name",
        initial: "untitled",
        confirmLabel: "Create folder",
      })) ?? "",
    );
    if (name === null) return;
    try {
      await fs.mkdir(joinPath(parentPath, name));
      await refreshEntries();
    } catch (error) {
      if (isLockRefusal(error)) {
        await handleCodeLockLost();
        return;
      }
      reportError(error);
    }
  }

  async function handleRename(path: string): Promise<void> {
    const segments = path.split("/");
    const oldName = segments[segments.length - 1];
    const parentPath = segments.slice(0, -1).join("/");
    const name = sanitizeSegmentName(
      (await dialogState.prompt({
        title: "Rename",
        label: "New name",
        initial: oldName ?? "",
        confirmLabel: "Rename",
      })) ?? "",
    );
    if (name === null || name === oldName) return;
    const newPath = joinPath(parentPath, name);
    // Land a pending write for this file *before* the rename, not after: a write
    // still queued when the rename lands would recreate the old path (writes
    // create files that don't exist), leaving a stray duplicate behind.
    scheduleFileWrite.flush();
    try {
      await fs.rename(path, newPath);
      projectModel.clearDraft(path);
      if (selectedPath === path) selectedPath = newPath;
      await refreshEntries();
      await projectModel.reload();
    } catch (error) {
      if (isLockRefusal(error)) {
        await handleCodeLockLost();
        return;
      }
      reportError(error);
    }
  }

  async function handleDelete(path: string): Promise<void> {
    if (
      !(await dialogState.confirm({
        title: "Delete",
        message: `Delete "${path}"? This can't be undone.`,
        confirmLabel: "Delete",
        danger: true,
      }))
    ) {
      return;
    }
    // Same reasoning as the rename: a write queued behind the delete would
    // resurrect the file the user just threw away.
    scheduleFileWrite.flush();
    try {
      await fs.rm(path, { recursive: true });
      projectModel.clearDraft(path);
      if (selectedPath === path || selectedPath?.startsWith(`${path}/`)) {
        selectedPath = null;
      }
      await refreshEntries();
      if (selectedPath === null) selectedPath = firstHclPath();
      await projectModel.reload();
    } catch (error) {
      if (isLockRefusal(error)) {
        await handleCodeLockLost();
        return;
      }
      reportError(error);
    }
  }
</script>

<svelte:window onpagehide={flushFileWrite} onkeydowncapture={handleRunKey} />

<!-- Same modular workspace as Modeling and Inventory: a file sidebar (Pane)
     beside the main area, with the editor filling all the height down to the
     diagnostics status bar that the project layout renders below this page. -->
<div
  class="flex flex-row flex-1 w-full min-h-0 overflow-hidden bg-base-100"
  data-testid="code-workspace"
>
  <Pane
    scope="code"
    title="Files"
    side="left"
    width={layout.leftWidth}
    hidden={layout.leftHidden}
    responsive={false}
    onhide={() => (layout = codePanes.hide(layout, "left"))}
    onshow={() => (layout = codePanes.show(layout, "left"))}
  >
    <div class="flex-1 min-h-0 overflow-auto p-3">
      <FileTree
        {entries}
        bind:selectedPath
        oncreatefile={readonly ? undefined : handleCreateFile}
        oncreatedirectory={readonly ? undefined : handleCreateDirectory}
        onrename={readonly ? undefined : handleRename}
        ondelete={readonly ? undefined : handleDelete}
      />
    </div>
  </Pane>

  <Splitter
    testid="code-splitter-left"
    panelName="files"
    value={layout.leftWidth}
    hidden={layout.leftHidden}
    onresize={(dx) =>
      (layout = codePanes.resize(
        layout,
        "left",
        Math.min(
          layout.leftWidth + dx,
          viewportCap(SIDE_PANEL_WIDTH_FRACTION, "width"),
        ),
      ))}
  />

  <main class="flex flex-col flex-1 min-w-0 min-h-0 bg-base-100">
    <PanelHeader
      title="Editor"
      level={1}
      inset="pane"
      data-tour={TOUR_TARGETS.editor}
    >
      {#snippet meta()}
        {#if selectedPath}
          <span
            class="min-w-0 truncate font-mono text-[13px] text-muted"
            data-testid="editor-path"
          >
            {selectedPath}
          </span>
        {/if}
      {/snippet}
      {#snippet actions()}
        {#if openScript !== null}
          {const path = $derived(openScript)}
          {#if runner.running}
            <button
              class="btn btn-sm panel-header-cell"
              onclick={() => runner.stop()}
            >
              <Icon
                icon={builtin("square")}
                class="h-3.5 w-3.5"
                strokeWidth={ICON_STROKE_EMPHASIS}
              />
              Stop
            </button>
          {:else}
            <button
              class="btn btn-sm btn-primary panel-header-cell"
              aria-keyshortcuts={ariaKeyShortcuts("code.run-script")}
              onclick={() => runScript(path)}
            >
              <Icon
                icon={builtin("play")}
                class="h-3.5 w-3.5"
                strokeWidth={ICON_STROKE_EMPHASIS}
              />
              Run
              <Kbd shortcut="code.run-script" />
            </button>
          {/if}
        {/if}
      {/snippet}
    </PanelHeader>
    {#if comparePin !== null}
      <div
        class="flex flex-wrap items-center gap-2 border-b border-line bg-base-200 px-4 py-2 text-sm"
        data-testid="compare-bar"
      >
        <span>
          Comparing with <span class="font-semibold">{comparedName}</span>
          {#if compared !== null && comparePin.kind === "baseline"}
            <span class="text-muted">
              (revision {compared.revision})
            </span>
          {/if}
          on the left
        </span>
        {#if compareFailed}
          <span class="text-error-ink">: it could not be loaded.</span>
        {:else if compared !== null}
          <span class="text-muted" data-testid="compare-summary">
            · {differing.length === 0
              ? "no files differ"
              : differing.length === 1
                ? "1 file differs:"
                : `${String(differing.length)} files differ:`}
          </span>
          {#each differing as file (file.path)}
            {#if file.removed}
              <span class="font-mono text-xs text-muted">
                {file.path} (not here)
              </span>
            {:else}
              <button
                class="btn btn-xs {file.path === selectedPath
                  ? 'btn-primary'
                  : 'btn-ghost'} font-mono"
                onclick={() => (selectedPath = file.path)}
              >
                {file.path}
              </button>
            {/if}
          {/each}
        {/if}
        <a class="btn btn-ghost btn-xs ms-auto" href={stopComparingHref}>
          Stop comparing
        </a>
      </div>
    {/if}
    {#if selectedPath === null}
      <div
        class="flex-1 min-h-0 flex items-center justify-center text-muted text-sm"
      >
        No file selected — create or pick one from the sidebar.
      </div>
    {:else if comparePin !== null && compared !== null}
      <div class="flex-1 min-h-0 w-full">
        <MonacoDiffEditor
          original={comparedContents.get(selectedPath) ?? ""}
          modified={content}
          {language}
        />
      </div>
    {:else}
      <div class="flex-1 min-h-0 w-full">
        <!-- Line numbers on: diagnostics name a line (`main.hcl:14`). -->
        <MonacoEditor
          bind:value={content}
          bind:editor
          {language}
          path={language === "javascript"
            ? (loadedPath ?? undefined)
            : undefined}
          surface="base-100"
          readOnly={readonly}
          {markers}
          {hoverForLine}
          options={{ lineNumbers: "on" }}
        />
      </div>
    {/if}
    {#if runner.run !== null}
      <Splitter
        testid="script-output-splitter"
        orientation="vertical"
        panelName="output"
        value={output.height}
        min={OUTPUT_MIN_HEIGHT}
        max={OUTPUT_MAX_HEIGHT}
        responsive={false}
        onresize={(dy) =>
          (output = outputPanel.resize(
            output,
            Math.min(
              output.height - dy,
              viewportCap(BOTTOM_BAR_HEIGHT_FRACTION, "height"),
            ),
          ))}
      />
      <section
        class="flex shrink-0 flex-col max-h-[70%]"
        style:height="{output.height}px"
        aria-label="Script output"
      >
        <ScriptOutput
          run={runner.run}
          codeHref={resolve(
            "/projects/[namespace]/[project]/code",
            projectParams(projectId),
          )}
          onclose={() => runner.close()}
        />
      </section>
    {/if}
  </main>
</div>
