<script lang="ts">
  import FieldLabel from "../../../../components/FieldLabel.svelte";
  import Modal from "../../../../components/Modal.svelte";
  import SuggestionPopup from "../../../../components/SuggestionPopup.svelte";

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
  let parentDropdownOpen = $state(false);
  let selectedSourceLabel = $state("");
  let definitionSearch = $state("");
  let definitionDropdownOpen = $state(false);
  let parentButton: HTMLButtonElement | null = $state(null);
  let definitionButton: HTMLButtonElement | null = $state(null);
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
      parentSearch = "";
      parentDropdownOpen = false;
      selectedSourceLabel = reusableDefinitions[0]?.sourceLabel ?? "";
      definitionSearch = "";
      definitionDropdownOpen = false;
      textAlign = "center";
      fontSize = "medium";
      compDetails = emptyComponentDetails();
    }
  });

  let filteredParents = $derived.by(() => {
    if (!parentSearch.trim()) return availableParents;
    const q = parentSearch.toLowerCase();
    return availableParents.filter(
      (p) =>
        p.label.toLowerCase().includes(q) || p.path.toLowerCase().includes(q),
    );
  });

  let selectedParentDisplay = $derived(
    availableParents.find((p) => p.key === selectedParentKey)?.path ??
      selectedParentKey,
  );

  let filteredDefinitions = $derived.by(() => {
    if (!definitionSearch.trim()) return reusableDefinitions;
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
>
  {#snippet heading()}<span class="text-primary">+</span> Create New Component{/snippet}

  <div class="py-3">
    {#if allowReuse}
      <div class="seg w-full">
        <button
          type="button"
          class="seg-item flex-1"
          aria-pressed={mode === "new"}
          onclick={() => (mode = "new")}
        >
          New Component Definition
        </button>
        <span
          class="flex flex-1 {reusableDefinitions.length === 0
            ? 'tooltip tooltip-bottom'
            : ''}"
          data-tip={reusableDefinitions.length === 0
            ? "No components defined yet"
            : null}
        >
          <button
            type="button"
            class="seg-item w-full"
            aria-pressed={mode === "reuse"}
            onclick={() => (mode = "reuse")}
            disabled={reusableDefinitions.length === 0}
          >
            Use Existing Component
          </button>
        </span>
      </div>
    {:else}
      <p class="text-xs text-base-content/50">
        Creates a new reusable component definition.
      </p>
    {/if}
    {#if allowReuse}
      <p class="text-xs text-base-content/50 mt-2">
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

        <div class="relative">
          <button
            id="new-comp-parent"
            bind:this={parentButton}
            type="button"
            class="input input-sm w-full text-left flex items-center justify-between font-mono text-xs"
            onclick={() => (parentDropdownOpen = !parentDropdownOpen)}
          >
            <span class="truncate">
              {selectedParentDisplay || "Select parent container..."}
            </span>
            <span class="text-base-content/50 ml-2">▾</span>
          </button>

          <SuggestionPopup
            anchor={parentButton}
            open={parentDropdownOpen}
            tag="div"
            class="bg-base-100 border border-base-300 shadow-(--shadow-overlay) p-2 space-y-2 flex flex-col overflow-hidden"
            data-testid="parent-picker-list"
          >
            <input
              type="text"
              bind:value={parentSearch}
              placeholder="Search system or container..."
              class="input input-xs w-full"
            />
            <div class="overflow-y-auto flex-1 space-y-1">
              {#if filteredParents.length === 0}
                <div class="text-xs text-base-content/50 p-2 italic">
                  No matching containers found
                </div>
              {:else}
                {#each filteredParents as parent (parent.key)}
                  <button
                    type="button"
                    class="w-full text-left px-2 py-1.5 text-xs flex items-center justify-between hover:bg-base-200 cursor-pointer {selectedParentKey ===
                    parent.key
                      ? 'bg-primary/10 text-primary font-semibold'
                      : ''}"
                    onclick={() => {
                      selectedParentKey = parent.key;
                      parentDropdownOpen = false;
                    }}
                  >
                    <span class="truncate font-mono">{parent.path}</span>
                    <span
                      class="badge badge-xs {parent.isSystem
                        ? ''
                        : 'badge-ghost'}"
                    >
                      {parent.isSystem ? "System" : "Component"}
                    </span>
                  </button>
                {/each}
              {/if}
            </div>
          </SuggestionPopup>
        </div>
      </div>
    {/if}

    {#if mode === "reuse"}
      <!-- Definition picker: pick which reusable definition to source -->
      <div class="form-control relative">
        <FieldLabel for="reuse-definition" required>
          Reusable Definition
        </FieldLabel>
        <div class="relative">
          <button
            id="reuse-definition"
            bind:this={definitionButton}
            type="button"
            class="input input-sm w-full text-left flex items-center justify-between font-mono text-xs"
            onclick={() => (definitionDropdownOpen = !definitionDropdownOpen)}
          >
            <span class="truncate">
              {reusableDefinitions.find(
                (d) => d.sourceLabel === selectedSourceLabel,
              )?.label ?? "Select a definition..."}
            </span>
            <span class="text-base-content/50 ml-2">▾</span>
          </button>
          <SuggestionPopup
            anchor={definitionButton}
            open={definitionDropdownOpen}
            tag="div"
            class="bg-base-100 border border-base-300 shadow-(--shadow-overlay) p-2 space-y-2 flex flex-col overflow-hidden"
            data-testid="definition-picker-list"
          >
            <input
              type="text"
              bind:value={definitionSearch}
              placeholder="Search definitions..."
              class="input input-xs w-full"
            />
            <div class="overflow-y-auto flex-1 space-y-1">
              {#if filteredDefinitions.length === 0}
                <div class="text-xs text-base-content/50 p-2 italic">
                  No matching definitions found
                </div>
              {:else}
                {#each filteredDefinitions as def (def.sourceLabel)}
                  <button
                    type="button"
                    class="w-full text-left px-2 py-1.5 text-xs flex items-center justify-between hover:bg-base-200 cursor-pointer {selectedSourceLabel ===
                    def.sourceLabel
                      ? 'bg-primary/10 text-primary font-semibold'
                      : ''}"
                    onclick={() => {
                      selectedSourceLabel = def.sourceLabel;
                      definitionDropdownOpen = false;
                    }}
                  >
                    <span class="truncate font-mono">{def.label}</span>
                  </button>
                {/each}
              {/if}
            </div>
          </SuggestionPopup>
        </div>
      </div>

      <div class="divider my-1"></div>
    {/if}

    <!-- 3. Component Details & Ports / Messages / Fields (Reusing NodeInspector) -->
    {#if mode === "new"}
      <div class="bg-base-200/50 p-4 border border-base-300">
        <h4 class="text-xs font-semibold text-base-content/70 mb-3">
          Component Properties & Ports
        </h4>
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
      <p class="text-xs text-base-content/60">
        The selected definition's body (including any children, ports, and
        internal connections) is reused as-is. This instance references it via
        <code class="inline-code">source</code>.
      </p>
    {/if}
  </div>

  {#snippet actions()}
    <button onclick={onclose} class="btn btn-sm btn-ghost">Cancel</button>
    <button
      onclick={handleCreate}
      disabled={!label.trim() || (mode === "reuse" && !selectedParentKey)}
      class="btn btn-sm btn-primary"
    >
      Create {mode === "new" ? "Definition" : "Instance"}
    </button>
  {/snippet}
</Modal>
