<script lang="ts">
  import DeleteConfirmPanel from "../../../../components/DeleteConfirmPanel.svelte";
  import TabBar from "../../../../components/TabBar.svelte";

  // Detail pane for the selected definition: one tab per facet of it.
  //
  // Fills the right `Pane` of the Inventory workspace, which owns the panel
  // header, width and hide/restore rail — this component only owns the tabs and
  // their content. The Description tab edits `docs/<label>.md` in the app's
  // `MonacoEditor`, the same component the Code page uses for these very files.
  import Markdown from "../../../../components/Markdown.svelte";
  import MonacoEditor from "../../../../components/MonacoEditor.svelte";
  import ComponentStyleFields from "../../../../components/ComponentStyleFields.svelte";
  import { SvelteSet } from "svelte/reactivity";
  // Type-only: the editor *type* without dragging the editor itself in, so
  // `DetailPane` does not become a second reason to load Monaco.
  import type * as monaco from "monaco-editor";
  import { onDestroy } from "svelte";
  import {
    projectLock,
    shouldReloadForVersion,
  } from "../../../../collab/projectLock.svelte";
  import type { ComponentPatch, SystemPatch } from "../../../../actionLog";
  import { createDebounced } from "../../../../debounce";
  import type { InventoryDefinition } from "./inventory";
  import { definitionDepth } from "./inventory";
  import { definitionNameProblem, systemNameProblem } from "./definitionName";
  import {
    DEFAULT_COLOR,
    DEFAULT_FONT,
    toBorderStyle,
  } from "../modeling/visuals";

  let {
    definition,
    docContent,
    ondocsave,
    onstylechange,
    onsystemstylechange,
    deleteBlockers,
    deleteBlockerKind,
    ondelete,
    onrename = undefined,
    takenLabels = [],
    readonly = false,
  }: {
    definition: InventoryDefinition | null;
    /** `docs/<label>.md` content: null when missing, undefined while loading. */
    docContent: string | null | undefined;
    /**
     * Persist edited documentation to the VFS. The label travels with the
     * text so a debounced write that lands after an entity switch still
     * reaches the file it was typed for, not the newly selected one.
     */
    ondocsave: (label: string, content: string) => Promise<void>;
    /**
     * Persist a component-style edit to the system model. Omitted when the
     * entity has no component to style (a system, which uses
     * `onsystemstylechange` instead) — a tab whose controls would silently
     * refuse is worse than no tab, because nothing on screen says the edit
     * went nowhere.
     */
    onstylechange?: ((patch: ComponentPatch) => Promise<void>) | undefined;
    /**
     * Persist a system-style edit (`full_name` / `icon` only) to the system
     * model. Omitted for components, which use `onstylechange` instead.
     * Exactly one of the two is supplied for any shown entity.
     */
    onsystemstylechange?: ((patch: SystemPatch) => Promise<void>) | undefined;
    /**
     * Paths blocking deletion of the shown entity: instance keys for a
     * component, bound view files for a system. Empty means deletion is
     * allowed (behind the type-to-confirm gate below).
     */
    deleteBlockers: string[];
    /** What the blockers are, for the blocked message wording. */
    deleteBlockerKind: "instance" | "view";
    /** Delete the shown entity from the system model. */
    ondelete: () => Promise<void>;
    /**
     * Rename the shown definition or system in the system model (a system
     * rename asks for confirmation first, see `RenameSystemModal`). Omitted
     * leaves the header read-only, mirroring the Connection Inspector's
     * disabled-when-no-handler pattern.
     */
    onrename?: ((newLabel: string) => Promise<void>) | undefined;
    /** Every label of the shown entity's kind in the model (definitions for a
     * definition, systems for a system), for taken-name checks. */
    takenLabels?: readonly string[];
    /** Freezes editing (lock holder) while keeping navigation live. */
    readonly?: boolean;
  } = $props();

  type Tab =
    "Description" | "Style" | "Ports" | "Requirements" | "Metadata" | "Delete";

  const TABS: readonly Tab[] = [
    "Description",
    "Ports",
    "Requirements",
    "Metadata",
    "Delete",
  ];

  let tabs = $derived<readonly Tab[]>(
    onstylechange === undefined && onsystemstylechange === undefined
      ? TABS
      : ["Description", "Style", ...TABS.slice(1)],
  );

  // Whether the open entity is a system rather than a component definition.
  // Systems reuse the definition card/pane via a synthetic definition; they
  // are renamed with their own op (`rename_system`) and name rules.
  let isSystem = $derived(onsystemstylechange !== undefined);

  // Why the header field's value cannot be the definition's name, shown under
  // the field. The value stays so the user can fix it (Escape puts the
  // current name back). Mirrors the Connection Inspector's `nameError`.
  let nameError = $state<string | null>(null);

  $effect(() => {
    // A different (or renamed) definition starts with a clean field.
    void definition?.label;
    nameError = null;
  });

  // Monaco options for the documentation editor, as one object so the identity is
  // stable (see `MonacoEditor`: options are read at create time, untracked).
  const DOC_EDITOR_OPTIONS = {
    // Prose wraps; Monaco's markdown configuration sets no `wordWrap`, so
    // without this a paragraph is one long horizontal scroll in a pane that is
    // two fifths of a row.
    wordWrap: "on",
    // No minimap: it is a map of a file you cannot scroll in a pane this narrow,
    // and for a document of a few paragraphs it is dots. The Code page keeps its
    // own, where files are long and the pane is wide.
    minimap: { enabled: false },
    // No occurrence highlighting: in Markdown it paints every other instance of
    // the word under the cursor, which is noise in a document rather than a
    // signal in code. It also keeps Monaco's word highlighter from scheduling
    // its debounce work, which rejects a promise nobody awaits when the editor
    // is disposed — an unhandled rejection that fails the story suite.
    occurrencesHighlight: "off",
  } as const satisfies monaco.editor.IStandaloneEditorConstructionOptions;

  let activeTab = $state<Tab>("Description");

  // The live Monaco instance while the doc editor is mounted. Only used to put
  // the cursor in the document when the editor opens — see the effect below.
  let docEditor = $state<monaco.editor.IStandaloneCodeEditor | undefined>(
    undefined,
  );

  // Reset per-entity editor state when switching between definitions so a
  // half-typed doc edit or delete confirmation does not leak across
  // selections. The active tab is deliberately kept: switching the focused
  // entity swaps what the pane shows, not which facet of it is open.
  let lastLabel = $state<string | null>(null);
  let docMode = $state<"view" | "edit">("view");
  let editText = $state("");

  // Edits auto-save once typing pauses — there is no Save button to forget.
  // The label is captured per call (not read live at write time), so a write
  // that lands after an entity switch still reaches the file it was typed
  // for. Switching entities flushes first for the same reason the Code page
  // flushes on file switch; unmount flushes for navigation away. The first
  // keystroke of a burst saves at once (leading edge) so the upload — and
  // with it the project lock — happens immediately.
  const DOC_WRITE_DEBOUNCE_MS = 500;
  const scheduleDocSave = createDebounced(
    (label: string, text: string) => {
      void ondocsave(label, text).then(() => {
        // The lock badge only refreshes on poll: re-read now so holding the
        // project shows promptly instead of up to one poll late. Skipped
        // while already holding (heartbeats renew the lease).
        if (!projectLock.holding) void projectLock.refresh();
      });
    },
    DOC_WRITE_DEBOUNCE_MS,
    { leading: true },
  );
  let lastScheduledDocText = $state<string | null>(null);
  $effect(() => {
    const label = definition?.label ?? null;
    if (label !== lastLabel) {
      scheduleDocSave.flush();
      lastLabel = label;
      docMode = "view";
      lastScheduledDocText = null;
    }
  });

  // Follower reload for the doc editor: the parent re-reads the file, but
  // only this pane can reach its own debouncer. On a remote version (never
  // the holder's own writes) cancel the queued save — it was composed
  // against the old revision — and drop to view mode so the fresh doc
  // shows. At most one debounce window of typing is lost, by directive.
  let docAppliedVersion: string | null = $state(null);
  $effect(() => {
    const current = projectLock.version;
    void projectLock.pollSeq;
    if (current === null) {
      docAppliedVersion = null;
      return;
    }
    if (docAppliedVersion === null) {
      docAppliedVersion = current;
      return;
    }
    const mine =
      projectLock.lockedBy !== null && projectLock.lockedBy === projectLock.me;
    if (
      !shouldReloadForVersion(docAppliedVersion, current, { mine, busy: false })
    )
      return;
    docAppliedVersion = current;
    scheduleDocSave.cancel();
    lastScheduledDocText = null;
    docMode = "view";
  });
  onDestroy(() => scheduleDocSave.flush());

  function commitName(input: HTMLInputElement): void {
    const current = definition?.label;
    if (current === undefined || current === null) return;
    const name = input.value.trim();
    if (name === current) {
      input.value = current;
      nameError = null;
      return;
    }
    const taken = takenLabels.filter((label) => label !== current);
    const problem = isSystem
      ? systemNameProblem(name, taken)
      : definitionNameProblem(name, taken);
    if (problem !== undefined) {
      nameError = problem;
      return;
    }
    nameError = null;
    // Flush a half-typed doc edit before the docs file itself moves: the
    // debouncer captured the old label, so landing after the rename would
    // resurrect `docs/<old>.md`.
    scheduleDocSave.flush();
    // Show the model's name until it reloads: a refused rename (reported as
    // a toast) then leaves the field matching the model.
    input.value = current;
    void onrename?.(name);
  }

  function cancelName(input: HTMLInputElement): void {
    if (definition === null) return;
    input.value = definition.label;
    nameError = null;
  }

  let portCount = $derived(definition?.ports.length ?? 0);
  let depth = $derived(definition ? definitionDepth(definition) : 0);

  // Opening the editor should put you *in* the document, not leave you to click
  // into it first — the point of "Edit" is to start typing. The handle arrives a
  // tick after `docMode` flips (the component mounts then), so this waits for
  // whichever of the two is still missing.
  $effect(() => {
    if (docMode === "edit") docEditor?.focus();
  });

  function startDocEdit(): void {
    editText = docContent ?? "";
    lastScheduledDocText = editText;
    docMode = "edit";
  }

  // Schedules a save while editing, once per distinct text: comparing against
  // the last scheduled text (rather than re-reading the file) means the
  // load effect's own initial assignment never schedules a write.
  $effect(() => {
    const label = definition?.label;
    if (docMode !== "edit" || label === undefined || label === null) return;
    if (editText === lastScheduledDocText) return;
    lastScheduledDocText = editText;
    scheduleDocSave(label, editText);
  });

  // Whether the editor holds unsaved text: the saved copy trails by the
  // debounce window, so a mismatch means a write is still in flight.
  let docDirty = $derived(editText !== (docContent ?? ""));
  function flattenTags(def: InventoryDefinition): string[] {
    const tags = new SvelteSet<string>(def.tags);
    const walk = (d: InventoryDefinition) => {
      for (const t of d.tags) tags.add(t);
      for (const c of d.children) walk(c);
    };
    walk(def);
    return [...tags];
  }
</script>

<div
  class="bg-base-100 flex flex-col flex-1 min-h-[180px] md:min-h-0 w-full min-w-0"
  data-testid="inventory-detail-pane"
>
  {#if !definition}
    <div
      class="flex-1 flex items-center justify-center text-sm text-base-content/50 p-4"
    >
      Select an entity in the Inventory Browser to inspect it.
    </div>
  {:else}
    <!--
      Definition header: the bare label as an editable field, following the
      Modeling inspector pattern (input, Enter/blur commits, Escape reverts,
      disabled when read-only) with the Connection Inspector's inline-error
      pattern. Systems use the same header; their rename is confirmed first.
    -->
    <div class="px-4 pt-3 pb-1">
      <div
        class="text-[11px] text-base-content/50 font-mono uppercase"
        data-testid="inventory-detail-kind"
      >
        {isSystem ? "System" : "Definition"}
      </div>
      <h3 class="flex items-center gap-2 text-base font-bold text-base-content">
        {#key definition.label}
          <input
            type="text"
            value={definition.label}
            onchange={(e) => commitName(e.currentTarget)}
            onkeydown={(e) => {
              if (e.key === "Enter") {
                // No keypress follows: a system rename opens a dialog whose
                // focused Rename button would take this Enter's keypress
                // and confirm at once.
                e.preventDefault();
                e.currentTarget.blur();
              }
              if (e.key === "Escape") cancelName(e.currentTarget);
            }}
            disabled={readonly || onrename === undefined}
            class="input input-sm font-bold text-base min-w-0 flex-1"
            class:input-error={nameError !== null}
            aria-label={isSystem ? "System name" : "Definition name"}
            title={isSystem
              ? "Rename the system (Enter to review, Escape to cancel)"
              : "Rename the definition (Enter to save, Escape to cancel)"}
            aria-invalid={nameError !== null}
            data-testid="inventory-definition-name-input"
          />
        {/key}
      </h3>
      {#if nameError !== null}
        <p
          class="text-xs text-error-ink mt-1"
          role="alert"
          data-testid="inventory-definition-name-error"
        >
          {nameError}
        </p>
      {/if}
    </div>
    <!--
        `text-xs` and scrollable for the same reason: the tabs do not fit
        the details panel at `text-sm`, and Metadata was clipped off the
        right edge — unreachable, not merely scrolled. Measured at 1280 wide
        the row now fits outright (383px of 383).
      -->
    <TabBar
      {tabs}
      bind:active={activeTab}
      label="Entity details"
      count={(tab) => (tab === "Ports" ? portCount : undefined)}
    />

    <div class="flex-1 min-h-0 overflow-auto p-4 text-sm flex flex-col">
      {#if activeTab === "Description"}
        {#if docMode === "edit"}
          <div class="flex-1 min-h-0 flex flex-col gap-2">
            <!-- Monaco, not a textarea: the Code page already edits Markdown in
                 it, so docs read and write the same way wherever you open
                 them. -->
            <div
              data-testid="inventory-doc-editor"
              class="flex-1 min-h-[200px] overflow-hidden border border-base-300"
            >
              <MonacoEditor
                bind:value={editText}
                bind:editor={docEditor}
                language="markdown"
                options={DOC_EDITOR_OPTIONS}
              />
            </div>
            <div class="flex gap-2 items-center">
              <span
                class="text-xs text-base-content/50"
                data-testid="inventory-doc-save-status"
              >
                {docDirty ? "Saving…" : "Saved"}
              </span>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-testid="inventory-doc-cancel-button"
                onclick={() => {
                  scheduleDocSave.flush();
                  docMode = "view";
                }}
              >
                Done
              </button>
            </div>
          </div>
        {:else}
          <div data-testid="inventory-doc-viewer">
            {#if docContent === undefined}
              <p class="text-base-content/50 italic">Loading documentation…</p>
            {:else if docContent === null}
              <p class="text-base-content/50 italic">
                No documentation yet — write it here; it is stored as
                <code>docs/{definition.label}.md</code>.
              </p>
              <button
                type="button"
                class="btn btn-outline btn-sm btn-primary mt-2"
                data-testid="inventory-doc-edit-button"
                onclick={startDocEdit}
              >
                Add documentation
              </button>
            {:else}
              <div class="flex items-center justify-between mb-2">
                <span
                  class="text-xs font-semibold uppercase tracking-wider text-base-content/70"
                >
                  Documentation
                </span>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  data-testid="inventory-doc-edit-button"
                  onclick={startDocEdit}
                >
                  Edit
                </button>
              </div>
              <Markdown content={docContent} />
            {/if}
          </div>
        {/if}
      {:else if activeTab === "Style" && (onstylechange !== undefined || onsystemstylechange !== undefined)}
        <!--
            The attributes come off the raw payload, so they arrive as the file
            spelled them: absent, or an empty string from hand-written HCL. The
            controls need the explicit default the read model normalizes to, or
            a select would hold a value that is not one of its options and select
            nothing. Systems show full name + icon only (`mode="system"`):
            they carry no color/border/font in the model.
          -->
        <div data-testid="inventory-style-fields">
          <ComponentStyleFields
            mode={onsystemstylechange !== undefined ? "system" : "component"}
            style={{
              full_name: definition.full_name,
              icon: definition.icon,
              color: definition.color || DEFAULT_COLOR,
              border: toBorderStyle(definition.border),
              font: definition.font || DEFAULT_FONT,
            }}
            onchange={(patch) =>
              onsystemstylechange !== undefined
                ? void onsystemstylechange({
                    full_name: patch.full_name,
                    icon: patch.icon,
                  })
                : void onstylechange?.(patch)}
          />
        </div>
      {:else if activeTab === "Ports"}
        {#if definition.ports.length === 0}
          <p class="text-base-content/50 italic">
            This definition has no ports.
          </p>
        {:else}
          <table class="table table-sm">
            <thead>
              <tr>
                <th>Port</th>
                <th>Protocol</th>
                <th>Role</th>
                <th>External</th>
                <th>Required</th>
              </tr>
            </thead>
            <tbody>
              {#each definition.ports as port (port.label)}
                <tr>
                  <td class="font-medium">
                    {port.label}
                    {#if port.inferred}
                      <span
                        class="badge badge-ghost badge-xs ml-1"
                        title={port.inferredFrom !== undefined
                          ? `Proxy port: inherits ${port.inferredFrom.owner}/${port.inferredFrom.port}.`
                          : "Proxy port: inherits its type from the delegation target."}
                      >
                        proxy
                      </span>
                    {/if}
                  </td>
                  <td>{port.protocol || "—"}</td>
                  <td>{port.role}</td>
                  <td>{port.external ? "yes" : "no"}</td>
                  <td>{port.required ? "yes" : "no"}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
      {:else if activeTab === "Requirements"}
        <p class="text-base-content/50 italic">
          Requirements tracing is not available yet — this tab is a placeholder
          for future requirement links.
        </p>
      {:else if activeTab === "Metadata"}
        <dl class="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5">
          <dt class="text-base-content/60">Label</dt>
          <dd class="font-medium">{definition.label}</dd>
          <dt class="text-base-content/60">Kind</dt>
          <dd>definition</dd>
          <dt class="text-base-content/60">Hierarchy level</dt>
          <dd>L{depth}</dd>
          <dt class="text-base-content/60">Leaf</dt>
          <dd>{definition.leaf ? "yes" : "no"}</dd>
          <dt class="text-base-content/60">Tags</dt>
          <dd>
            {#if flattenTags(definition).length === 0}
              <span class="text-base-content/50">none</span>
            {:else}
              <div class="flex flex-wrap gap-1">
                {#each flattenTags(definition) as tag (tag)}
                  <span class="badge badge-ghost badge-sm normal-case">
                    {tag}
                  </span>
                {/each}
              </div>
            {/if}
          </dd>
          <dt class="text-base-content/60">Child components</dt>
          <dd>{definition.children.length}</dd>
        </dl>
      {:else if activeTab === "Delete"}
        <DeleteConfirmPanel
          label={definition.label}
          blockers={deleteBlockers.map((b) => ({ key: b, text: b }))}
          blockersTitle={deleteBlockerKind === "instance"
            ? "Still used in the project — remove these first"
            : "Still has bound views — delete them first (Code page or Modeling's view list)"}
          {ondelete}
          testid="inventory-delete-tab"
          confirmTestid="inventory-delete-confirm"
          inputId="delete-confirm-input"
        />
      {/if}
    </div>
  {/if}
</div>
