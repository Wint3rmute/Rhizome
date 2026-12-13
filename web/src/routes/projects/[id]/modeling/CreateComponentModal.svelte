<script lang="ts">
  import { untrack } from "svelte";
  import EmptyHint from "../../../../components/EmptyHint.svelte";
  import FieldLabel from "../../../../components/FieldLabel.svelte";
  import Modal from "../../../../components/Modal.svelte";
  import SegmentedControl from "../../../../components/SegmentedControl.svelte";
  import Combobox from "../../../../components/Combobox.svelte";

  import type { ComponentData, PortData } from "../../../../modelView";
  import type { DefinitionOption } from "../../../../modelView";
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
    oncreate: (data: {
      label: string;
      parentKey: string;
      full_name: string;
      tags: string[];
      leaf: boolean;
      ports: PortData[];
      sourceLabel?: string;
      textAlign?: TextAlign;
      fontSize?: FontSize;
      position?: { x: number; y: number };
    }) => void;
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

  function emptyComponentDetails(): ComponentData {
    return {
      label: "",
      full_name: "",
      color: "default",
      border: "solid",
      font: "unstyled",
      tags: [],
      leaf: true,
      ports: [],
    };
  }

  let compDetails = $state<ComponentData>(emptyComponentDetails());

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
      compDetails = emptyComponentDetails();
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
    const data: {
      label: string;
      parentKey: string;
      full_name: string;
      tags: string[];
      leaf: boolean;
      ports: PortData[];
      sourceLabel?: string;
      textAlign?: TextAlign;
      fontSize?: FontSize;
      position?: { x: number; y: number };
    } = {
      label: trimmed,
      parentKey: selectedParentKey,
      full_name: compDetails.full_name ?? "",
      tags: compDetails.tags ?? [],
      leaf: compDetails.leaf,
      ports: compDetails.ports,
    };
    if (mode === "reuse") data.sourceLabel = selectedSourceLabel;
    if (textAlign !== undefined) data.textAlign = textAlign;
    if (fontSize !== "medium") data.fontSize = fontSize;
    if (initialPosition !== undefined) data.position = initialPosition;
    oncreate(data);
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

    <!-- 3. Component Details & Ports / Messages / Fields (Reusing NodeInspector) -->
    {#if mode === "new"}
      <div class="bg-base-200/50 p-4 border border-base-300">
        <h4 class="panel-section-title mb-3">Component Properties & Ports</h4>
        <NodeInspector
          componentKey={selectedParentKey
            ? `${selectedParentKey}/${label || "untitled"}`
            : label || "untitled"}
          component={{
            ...compDetails,
            label: label || "untitled",
          }}
          {textAlign}
          {fontSize}
          showName={false}
          onupdate={(patch) => {
            Object.assign(compDetails, patch);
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
    {:else}
      <p class="text-xs text-muted">
        The selected definition's body (including any children, ports, and
        internal connections) is reused as-is. This instance references it via
        <code class="inline-code">source</code>.
      </p>
    {/if}
  </div>
</Modal>
