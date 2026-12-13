<script lang="ts">
  import { untrack } from "svelte";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import FieldLabel from "../../../../../components/FieldLabel.svelte";
  import Modal from "../../../../../components/Modal.svelte";
  import SegmentedControl from "../../../../../components/SegmentedControl.svelte";
  import Combobox from "../../../../../components/Combobox.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { ICON_STROKE_EMPHASIS, builtin } from "../../../../../iconHelper";

  import type { ComponentData } from "../../../../../modelView";
  import type { DefinitionOption } from "../../../../../modelView";
  import type { CreateComponentRequest } from "./createComponent";
  import type { FontSize, TextAlign } from "./geometry";
  import NodeInspector from "./NodeInspector.svelte";

  interface ParentOption {
    key: string;
    label: string;
    isSystem: boolean;
    path: string;
  }

  interface Props {
    isOpen: boolean;
    availableParents: ParentOption[];
    /** Reusable definitions available for "Use Existing Component" mode. */
    reusableDefinitions: DefinitionOption[];
    /** Hide the mode toggle and lock the modal to "New Component Definition".
     * For callers that only create top-level definitions (e.g. Inventory),
     * where placing an instance makes no sense. */
    allowReuse?: boolean;
    defaultParentKey?: string | undefined;
    initialPosition?: { x: number; y: number } | undefined;
    oncreate: (request: CreateComponentRequest) => void;
    onclose: () => void;
  }

  let {
    isOpen,
    availableParents,
    reusableDefinitions,
    allowReuse = true,
    defaultParentKey,
    initialPosition,
    oncreate,
    onclose,
  }: Props = $props();

  /** "new" = define an inline body; "reuse" = source an existing definition. */
  type Mode = "new" | "reuse";
  let mode = $state<Mode>("new");

  let label = $state("");
  let selectedParentKey = $state("");
  let parentSearch = $state("");
  let selectedSourceLabel = $state("");
  let definitionSearch = $state("");
  let textAlign = $state<TextAlign>("center");
  let fontSize = $state<FontSize>("medium");
  // Everything but the name starts folded away: a component needs only a
  // name, and the rest can be set later in the inspector. Folding hides the
  // fields; what was set in them is still created.
  let advancedOpen = $state(false);

  /** The new definition's attributes as the inspector edits them: a
   * component minus its name (the field above) and provenance. */
  type DefinitionDraft = Omit<ComponentData, "label" | "source">;

  function emptyDraft(): DefinitionDraft {
    return {
      full_name: "",
      color: "default",
      border: "solid",
      font: "unstyled",
      tags: [],
      leaf: true,
      ports: [],
    };
  }

  let draft = $state<DefinitionDraft>(emptyDraft());

  $effect(() => {
    if (isOpen) {
      mode = "new";
      label = "";
      selectedParentKey = defaultParentKey || (availableParents[0]?.key ?? "");
      selectedSourceLabel = reusableDefinitions[0]?.sourceLabel ?? "";
      untrack(() => {
        parentSearch = parentPath(selectedParentKey);
        definitionSearch = definitionName(selectedSourceLabel);
      });
      textAlign = "center";
      fontSize = "medium";
      advancedOpen = false;
      draft = emptyDraft();
    }
  });

  let filteredParents = $derived.by(() => {
    if (!parentSearch.trim() || parentSearch === selectedParentDisplay) {
      return availableParents;
    }
    const q = parentSearch.toLowerCase();
    return availableParents.filter(
      (p) =>
        p.label.toLowerCase().includes(q) || p.path.toLowerCase().includes(q),
    );
  });

  // The pickers' fields show the selection; typing searches, and leaving the
  // field puts the selection back.
  function parentPath(key: string): string {
    return availableParents.find((p) => p.key === key)?.path ?? key;
  }
  function definitionName(sourceLabel: string): string {
    return (
      reusableDefinitions.find((d) => d.sourceLabel === sourceLabel)?.label ??
      ""
    );
  }
  let selectedParentDisplay = $derived(parentPath(selectedParentKey));

  let filteredDefinitions = $derived.by(() => {
    if (
      !definitionSearch.trim() ||
      definitionSearch === definitionName(selectedSourceLabel)
    ) {
      return reusableDefinitions;
    }
    const q = definitionSearch.toLowerCase();
    return reusableDefinitions.filter(
      (d) =>
        d.sourceLabel.toLowerCase().includes(q) ||
        d.label.toLowerCase().includes(q),
    );
  });

  function handleCreate() {
    const trimmed = label.trim();
    if (!trimmed) return;
    const request: CreateComponentRequest = {
      label: trimmed,
      parentKey: selectedParentKey,
      // The whole draft, not a list of its fields: a hand-kept list is how
      // the icon, color, border, font and full name were dropped on create.
      definition: mode === "new" ? $state.snapshot(draft) : {},
    };
    if (mode === "reuse") request.sourceLabel = selectedSourceLabel;
    request.textAlign = textAlign;
    if (fontSize !== "medium") request.fontSize = fontSize;
    if (initialPosition !== undefined) request.position = initialPosition;
    oncreate(request);
  }
</script>

<Modal
  open={isOpen}
  {onclose}
  title="Create New Component"
  testid="create-component-modal"
  width="2xl"
  confirm={{
    label: mode === "new" ? "Create definition" : "Create instance",
    onclick: handleCreate,
    disabled: !label.trim() || (mode === "reuse" && !selectedParentKey),
  }}
>
  {#snippet heading()}<span class="text-primary">+</span> Create New Component{/snippet}

  <div class="py-3">
    {#if allowReuse}
      <SegmentedControl
        fill
        options={[
          { value: "new", label: "New Component Definition" },
          {
            value: "reuse",
            label: "Use Existing Component",
            disabled: reusableDefinitions.length === 0,
            tip:
              reusableDefinitions.length === 0
                ? "No components defined yet"
                : undefined,
          },
        ]}
        value={mode}
        onchange={(next) => (mode = next)}
      />
    {:else}
      <p class="text-xs text-muted">
        Creates a new reusable component definition.
      </p>
    {/if}
    {#if allowReuse}
      <p class="text-xs text-muted mt-2">
        {mode === "new"
          ? "Creates a new reusable component definition and places it in the current system."
          : "Places an instance of an existing definition inside the chosen system/container."}
      </p>
    {/if}
  </div>

  <div class="overflow-y-auto flex-1 py-1 space-y-4 pr-1">
    <!-- 1. Component Name -->
    <div class="form-control">
      <FieldLabel for="new-comp-name" required>
        {mode === "new" ? "Definition Name" : "Instance Name"}
      </FieldLabel>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        id="new-comp-name"
        type="text"
        bind:value={label}
        placeholder={mode === "new"
          ? "e.g. flight-controller, sensor, battery"
          : "Local instance name"}
        class="input input-sm w-full font-medium"
        autofocus
        onkeydown={(e) => {
          if (e.key === "Enter" && label.trim()) {
            handleCreate();
          }
        }}
      />
    </div>

    {#if mode === "reuse"}
      <!-- 2. Searchable Parent Container Selector (only for instances) -->
      <div class="form-control relative">
        <FieldLabel for="new-comp-parent" required>
          Parent System / Container
        </FieldLabel>

        <Combobox
          id="new-comp-parent"
          items={filteredParents}
          key={(parent) => parent.key}
          bind:value={parentSearch}
          placeholder="Search systems and containers"
          class="input input-sm w-full font-mono text-xs"
          listTestid="parent-picker-list"
          onpick={(parent) => {
            selectedParentKey = parent.key;
            parentSearch = parent.path;
          }}
          onblur={() => (parentSearch = selectedParentDisplay)}
        >
          {#snippet option(parent)}
            <span class="flex-1 truncate font-mono text-xs">{parent.path}</span>
            <span class="text-xs text-muted">
              {parent.isSystem ? "system" : "component"}
            </span>
          {/snippet}
          {#snippet empty()}
            <EmptyHint>No matching containers found</EmptyHint>
          {/snippet}
        </Combobox>
      </div>
    {/if}

    {#if mode === "reuse"}
      <!-- Definition picker: pick which reusable definition to source -->
      <div class="form-control relative">
        <FieldLabel for="reuse-definition" required>
          Reusable Definition
        </FieldLabel>
        <Combobox
          id="reuse-definition"
          items={filteredDefinitions}
          key={(def) => def.sourceLabel}
          bind:value={definitionSearch}
          placeholder="Search definitions"
          class="input input-sm w-full font-mono text-xs"
          listTestid="definition-picker-list"
          onpick={(def) => {
            selectedSourceLabel = def.sourceLabel;
            definitionSearch = def.label;
          }}
          onblur={() =>
            (definitionSearch = definitionName(selectedSourceLabel))}
        >
          {#snippet option(def)}
            <span class="truncate font-mono text-xs">{def.label}</span>
          {/snippet}
          {#snippet empty()}
            <EmptyHint>No matching definitions found</EmptyHint>
          {/snippet}
        </Combobox>
      </div>

      <div class="divider my-1"></div>
    {/if}

    <!-- 3. Component properties and ports (NodeInspector), folded away
         under "Advanced" -->
    {#if mode === "new"}
      <div
        class="border border-base-300"
        data-testid="create-component-advanced"
      >
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-left hover:bg-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)"
          aria-expanded={advancedOpen}
          aria-controls="new-comp-advanced"
          onclick={() => (advancedOpen = !advancedOpen)}
        >
          <Icon
            icon={builtin(advancedOpen ? "chevron-down" : "chevron-right")}
            class="h-4 w-4 shrink-0 text-muted"
            strokeWidth={ICON_STROKE_EMPHASIS}
          />
          <span class="text-xs font-semibold">Advanced</span>
          <span class="truncate text-xs text-muted">
            Component properties & ports
          </span>
        </button>
        <div
          id="new-comp-advanced"
          class="border-t border-base-300 bg-base-200/50 p-4"
          hidden={!advancedOpen}
        >
          <NodeInspector
            componentKey={selectedParentKey
              ? `${selectedParentKey}/${label || "untitled"}`
              : label || "untitled"}
            component={{
              ...draft,
              label: label || "untitled",
            }}
            {textAlign}
            {fontSize}
            showName={false}
            onupdate={(patch) => {
              Object.assign(draft, patch);
            }}
            onrename={(newLabel) => {
              label = newLabel;
            }}
            onsettextalign={(align) => {
              textAlign = align;
            }}
            onsetfontsize={(size) => {
              fontSize = size;
            }}
          />
        </div>
      </div>
    {:else}
      <p class="text-xs text-muted">
        The selected definition's body (including any children, ports, and
        internal connections) is reused as-is. This instance references it via
        <code class="inline-code">source</code>.
      </p>
    {/if}
  </div>
</Modal>
