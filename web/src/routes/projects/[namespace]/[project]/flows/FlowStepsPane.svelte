<script lang="ts">
  // Edit mode's left pane: the Flow's name, its ordered steps (drag a step,
  // or Alt+Up/Down on it, to move it), New step, Duplicate, Delete step, and
  // deleting the whole Flow.
  import PanelSection from "../../../../../components/PanelSection.svelte";
  import FieldLabel from "../../../../../components/FieldLabel.svelte";
  import type {
    FlowDefinition,
    FlowStep,
  } from "../../../../../rhizome_wasm_wrapper";
  import { displayName } from "./playback";

  let {
    flow,
    index,
    readonly,
    onSelect,
    onMove,
    onAdd,
    onDuplicate,
    onDelete,
    onRename,
    onDeleteFlow,
  }: {
    flow: FlowDefinition;
    /** The step being edited. */
    index: number | undefined;
    readonly: boolean;
    onSelect: (label: string) => void;
    onMove: (label: string, to: number) => void;
    onAdd: () => void;
    onDuplicate: () => void;
    onDelete: () => void;
    onRename: (name: string) => void;
    onDeleteFlow: () => void;
  } = $props();

  let steps = $derived<FlowStep[]>(flow.steps);

  // Saved when the field is left (or on Enter): one edit, one undo step.
  let nameDraft = $derived(flow.full_name);

  function saveName(): void {
    if (nameDraft.trim() !== flow.full_name) onRename(nameDraft);
  }

  let dragFrom = $state<number | null>(null);
  let dragOver = $state<number | null>(null);

  function onStepKeydown(event: KeyboardEvent, i: number, label: string) {
    if (readonly || !event.altKey) return;
    if (event.key === "ArrowUp" && i > 0) {
      event.preventDefault();
      onMove(label, i - 1);
    } else if (event.key === "ArrowDown" && i < steps.length - 1) {
      event.preventDefault();
      onMove(label, i + 1);
    }
  }

  function onDrop(event: DragEvent, i: number): void {
    event.preventDefault();
    const from = dragFrom;
    dragFrom = null;
    dragOver = null;
    const label = from === null ? undefined : steps[from]?.label;
    if (from === null || from === i || label === undefined) return;
    onMove(label, i);
  }
</script>

<div
  class="flex-1 min-h-0 overflow-y-auto flex flex-col p-3"
  data-testid="flow-steps-pane"
>
  <div>
    <FieldLabel for="flow-name">Flow title</FieldLabel>
    <input
      id="flow-name"
      class="input input-sm w-full font-semibold"
      bind:value={nameDraft}
      placeholder={flow.label}
      disabled={readonly}
      onchange={saveName}
      onkeydown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
    <p class="text-xs text-base-content/60 mt-1">
      Label <code>{flow.label}</code> (the file and links keep it)
    </p>
  </div>

  <PanelSection title="Steps" divided class="flex flex-col gap-2">
    {#if steps.length === 0}
      <p class="text-sm text-base-content/70">This Flow has no steps yet.</p>
    {:else}
      <ol
        class="menu w-full p-0 shadow-none bg-transparent"
        aria-label="Steps"
        data-testid="flow-editor-steps"
      >
        {#each steps as candidate, i (candidate.label)}
          <li
            draggable={!readonly}
            class={[
              "border-primary",
              dragFrom === i && "opacity-50",
              dragOver === i &&
                dragFrom !== null &&
                dragFrom > i &&
                "border-t-2",
              dragOver === i &&
                dragFrom !== null &&
                dragFrom < i &&
                "border-b-2",
            ]}
            ondragstart={(event) => {
              dragFrom = i;
              event.dataTransfer?.setData("text/plain", candidate.label);
              if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
            }}
            ondragover={(event) => {
              if (dragFrom === null) return;
              event.preventDefault();
              dragOver = i;
            }}
            ondragleave={() => {
              if (dragOver === i) dragOver = null;
            }}
            ondrop={(event) => onDrop(event, i)}
            ondragend={() => {
              dragFrom = null;
              dragOver = null;
            }}
          >
            <button
              type="button"
              data-step-label={candidate.label}
              class={[i === index && "menu-active"]}
              aria-current={i === index ? "step" : undefined}
              aria-keyshortcuts={readonly
                ? undefined
                : "Alt+ArrowUp Alt+ArrowDown"}
              title={readonly ? undefined : "Drag, or Alt+↑/↓, to reorder"}
              onclick={() => onSelect(candidate.label)}
              onkeydown={(event) => onStepKeydown(event, i, candidate.label)}
            >
              <span class={["badge badge-sm", i !== index && "badge-ghost"]}>
                {i + 1}
              </span>
              <span class="flex-1 truncate text-left">
                {displayName(candidate)}
              </span>
              {#if candidate.view}
                <span class="text-xs opacity-60">
                  {candidate.view}
                </span>
              {/if}
            </button>
          </li>
        {/each}
      </ol>
    {/if}
    {#if !readonly}
      <button type="button" class="btn btn-sm btn-primary" onclick={onAdd}>
        + New step
      </button>
      <div class="flex gap-1">
        <button
          type="button"
          class="btn btn-sm flex-1"
          disabled={index === undefined}
          onclick={onDuplicate}
        >
          Duplicate
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost text-error flex-1"
          disabled={index === undefined}
          onclick={onDelete}
        >
          Delete step
        </button>
      </div>
    {/if}
  </PanelSection>

  {#if !readonly}
    <div class="mt-auto pt-3 border-t border-base-300">
      <button
        type="button"
        class="btn btn-sm btn-ghost text-error"
        onclick={onDeleteFlow}
      >
        Delete Flow
      </button>
    </div>
  {/if}
</div>
