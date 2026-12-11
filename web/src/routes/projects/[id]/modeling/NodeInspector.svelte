<script lang="ts">
  import FieldLabel from "../../../../components/FieldLabel.svelte";
  import { resolve } from "$app/paths";
  import type { ComponentPatch } from "../../../../actionLog";
  import { FONT_SIZES, type FontSize, type TextAlign } from "./geometry";
  import type { ComponentData, PortData } from "../../../../modelView";
  import ComponentStyleFields from "../../../../components/ComponentStyleFields.svelte";
  import TagInput from "../../../../components/TagInput.svelte";
  import PortEditor from "./PortEditor.svelte";

  interface Props {
    componentKey: string;
    component: ComponentData;
    textAlign: TextAlign;
    /** Label size of this node in the open view. */
    fontSize: FontSize;
    /**
     * The attributes the inspector can edit. Deliberately `ComponentPatch` and
     * not `Partial<ComponentData>`: `source` is part of the component's
     * read-model but is not an editable attribute (re-sourcing an instance is a
     * different operation), and this is the boundary that keeps the two apart.
     */
    onupdate: (patch: ComponentPatch) => void;
    onrename: (newLabel: string) => void;
    /**
     * Rename a port in the model, rewriting the connections that end on it.
     * Omitted (e.g. a draft component in the creation modal, not yet in the
     * model), the port's name is edited as part of the `ports` list instead.
     */
    onrenameport?: ((label: string, newLabel: string) => void) | undefined;
    onsettextalign: (align: TextAlign) => void;
    onsetfontsize: (size: FontSize) => void;
    ondelete?: () => void;
    /** Hide the name field (the creation modal already has its own). */
    showName?: boolean;
    /**
     * Project the component lives in, used to address the Inventory page of the
     * definition this instance was sourced from. Omit it and an instance shows
     * no source row at all — a link with nowhere to point is worse than none.
     */
    projectId?: string | undefined;
    /**
     * Freezes every editing control via a disabled fieldset around the whole
     * panel. The source link stays live — fieldsets do not disable anchors —
     * so the definition behind the instance remains reachable.
     */
    readonly?: boolean;
    /** Tags used elsewhere in the model, offered as completions. */
    knownTags?: readonly string[];
  }

  // Which file each panel's attributes are written to, named the way the user
  // would: the model file, or the open view's own file. `<view>` is a
  // placeholder -- the inspector does not know which view is open.
  const SCOPE_FILE = { component: "main.hcl", view: "views/<view>.hcl" };

  const FONT_SIZE_LABELS: Record<FontSize, string> = {
    small: "Small",
    medium: "Medium",
    large: "Large",
    xl: "XL",
  };

  let {
    componentKey,
    component,
    textAlign,
    fontSize,
    onupdate,
    onrename,
    onrenameport = undefined,
    onsettextalign,
    onsetfontsize,
    ondelete,
    showName = true,
    projectId = undefined,
    readonly = false,
    knownTags = [],
  }: Props = $props();

  // Where "Source" goes. Inventory addresses a definition by its bare label, so
  // this is the definition's own label rather than this instance's path.
  let sourceHref = $derived(
    component.source === undefined || projectId === undefined
      ? null
      : resolve("/projects/[id]/inventory/[...label]", {
          id: projectId,
          label: component.source,
        }),
  );

  let editLabel = $state("");
  let editLeaf = $state(false);

  $effect(() => {
    editLabel = component.label;
    editLeaf = component.leaf;
  });

  function handleLabelBlur() {
    const trimmed = editLabel.trim();
    if (trimmed && trimmed !== component.label) {
      onrename(trimmed);
    } else {
      editLabel = component.label;
    }
  }

  function handleLeafChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    editLeaf = checked;
    onupdate({ leaf: checked });
  }

  // ── Port Operations ───────────────────────────────────────────────────────────

  function handleAddPort() {
    const portName = prompt(
      "Port name?",
      `port-${component.ports.length + 1}`,
    )?.trim();
    if (!portName) return;
    const newPorts = [
      ...component.ports,
      {
        label: portName,
        full_name: "",
        // Empty on purpose: no protocol is assumed for a new port, and the
        // Interfaces page flags it until one is chosen.
        protocol: "",
        role: "peer" as const,
        external: false,
        required: true,
        tags: [],
      },
    ];
    onupdate({ ports: newPorts });
  }

  function handleDeletePort(portIdx: number) {
    const newPorts = component.ports.filter((_, i) => i !== portIdx);
    onupdate({ ports: newPorts });
  }

  // Renames through the model when the component is in it (rewriting the
  // connections that end on the port), else edits the draft's `ports` list.
  function renamePort(portIdx: number, newLabel: string) {
    const port = component.ports[portIdx];
    if (port === undefined) return;
    if (onrenameport) onrenameport(port.label, newLabel);
    else handleUpdatePort(portIdx, { label: newLabel });
  }

  function handleUpdatePort(portIdx: number, patch: Partial<PortData>) {
    const newPorts = component.ports.map((p, i) =>
      i === portIdx ? { ...p, ...patch } : p,
    );
    onupdate({ ports: newPorts });
  }
</script>

<!-- A fieldset (not a div) for the root: `disabled` freezes every editing
     control inside at once, with no per-input plumbing. Borders, padding,
     and the fieldset's minimum content width are zeroed so it lays out
     exactly like the div it replaces. -->
<fieldset
  disabled={readonly}
  class="space-y-4 text-sm border-0 p-0 m-0 min-w-0"
  data-testid="node-inspector"
>
  <!-- Component Info -->
  <div class="space-y-2">
    <div
      class="text-[11px] text-base-content/50 font-mono truncate"
      title={componentKey}
    >
      {componentKey}
    </div>

    <!--
      Two panels, because a node's attributes do not all live in one file.
      Everything below the divider here is written to the system model and
      travels with the component; the alignment button after it is written to
      the open view file and to nothing else. Rendered in one list the two are
      indistinguishable, so the headings carry a hover popup naming the file
      each half writes to.
    -->
    <div class="space-y-2" data-testid="component-attributes">
      <span
        class="tooltip tooltip-right block w-fit text-[10px] font-semibold text-base-content/50"
        data-testid="component-attributes-heading"
        data-tip="Written to {SCOPE_FILE.component} — these travel with the component wherever it is used"
      >
        Component
      </span>
      {#if showName}
        <div class="form-control">
          <FieldLabel for="comp-name-input">Instance Name</FieldLabel>
          <input
            id="comp-name-input"
            type="text"
            bind:value={editLabel}
            onblur={handleLabelBlur}
            class="input input-sm w-full font-medium"
          />
        </div>
      {/if}

      <!--
      Source before the style block, not after it. It used to sit under the
      full-name box; with full_name now inside the shared style block, keeping
      that spot would put a link about *provenance* below the color and border
      pickers. Name and source are both about which component this is, so they
      stay adjacent, and everything about how it looks follows.
    -->
      {#if sourceHref !== null}
        <div
          class="text-[11px] font-mono truncate"
          data-testid="component-source"
        >
          <span class="text-base-content/50">Source:</span>
          <a
            href={sourceHref}
            class="link link-primary"
            title="Open the definition '{component.source}' in Inventory"
          >
            {component.source}
          </a>
        </div>
      {/if}

      <ComponentStyleFields style={component} onchange={onupdate} />

      <div class="form-control">
        <FieldLabel for="comp-tags-input">Tags</FieldLabel>
        <TagInput
          id="comp-tags-input"
          tags={component.tags ?? []}
          {knownTags}
          onchange={(tags) => onupdate({ tags })}
        />
      </div>

      <div class="form-control">
        <label class="label cursor-pointer justify-start gap-2 py-1">
          <input
            type="checkbox"
            checked={editLeaf}
            onchange={handleLeafChange}
            class="checkbox checkbox-xs checkbox-primary"
          />
          <span class="label-text font-medium">Atomic (no sub-components)</span>
        </label>
      </div>
    </div>

    <div class="divider my-1"></div>

    <div class="space-y-1 pt-1" data-testid="view-attributes">
      <span
        class="tooltip tooltip-right block w-fit text-[10px] font-semibold text-base-content/50"
        data-testid="view-attributes-heading"
        data-tip="Written to {SCOPE_FILE.view} — these apply to this diagram only"
      >
        This view
      </span>
      <div class="space-y-1 pt-1">
        <span class="text-xs font-semibold text-base-content/70">
          Text alignment
        </span>
        <div class="seg w-full">
          <button
            class="seg-item flex-1"
            aria-pressed={textAlign === "center"}
            onclick={() => onsettextalign("center")}
          >
            Center
          </button>
          <button
            class="seg-item flex-1"
            aria-pressed={textAlign === "top-center"}
            onclick={() => onsettextalign("top-center")}
          >
            Top
          </button>
          <button
            class="seg-item flex-1"
            aria-pressed={textAlign === "top-left"}
            onclick={() => onsettextalign("top-left")}
          >
            Top-left
          </button>
        </div>
      </div>
      <div class="space-y-1 pt-1">
        <span class="text-xs font-semibold text-base-content/70">
          Font size
        </span>
        <div class="seg w-full" data-testid="font-size">
          {#each FONT_SIZES as size (size)}
            <button
              class="seg-item flex-1"
              aria-pressed={fontSize === size}
              onclick={() => onsetfontsize(size)}
            >
              {FONT_SIZE_LABELS[size]}
            </button>
          {/each}
        </div>
      </div>
    </div>
  </div>

  <div class="divider my-2"></div>

  <!-- Ports Section -->
  <div class="space-y-3">
    <div class="flex items-center justify-between">
      <span class="text-xs font-semibold text-base-content/70">
        Ports ({component.ports.length})
      </span>
      <button
        onclick={handleAddPort}
        class="btn btn-xs btn-outline btn-primary"
        title="Add a new typed port"
      >
        + Add Port
      </button>
    </div>

    {#if component.ports.length === 0}
      <p class="text-xs text-base-content/50 italic">
        No ports declared yet. Add a port to specify protocols and message
        schemas.
      </p>
    {:else}
      <!-- Ports sit flat on the inspector, one hairline between each. -->
      <div class="divide-y divide-base-300 [&>*]:py-3 [&>*:first-child]:pt-0">
        {#each component.ports as port, portIdx (portIdx)}
          <PortEditor
            {port}
            siblingLabels={component.ports
              .filter((_, i) => i !== portIdx)
              .map((p) => p.label)}
            onupdate={(patch) => handleUpdatePort(portIdx, patch)}
            onrename={(newLabel) => renamePort(portIdx, newLabel)}
            ondelete={() => handleDeletePort(portIdx)}
          />
        {/each}
      </div>
    {/if}
  </div>

  {#if ondelete}
    <div class="divider my-2"></div>
    <button
      onclick={() => ondelete?.()}
      class="btn btn-xs btn-outline btn-error w-full"
      title="Remove this component from the current view (keeps it in the system model)"
    >
      Remove from View
    </button>
  {/if}
</fieldset>
