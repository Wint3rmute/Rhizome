<script lang="ts">
  // Edit mode's left pane: the Flow's name, its ordered steps (drag a step,
  // or Alt+Up/Down on it, to move it), New step, Duplicate, Delete step, and
  // deleting the whole Flow.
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

  let steps = $derived<FlowStep[]>(flow.steps ?? []);

  // Saved when the field is left (or on Enter): one edit, one undo step.
  let nameDraft = $derived(flow.full_name ?? "");

  function saveName(): void {
    if (nameDraft.trim() !== (flow.full_name ?? "")) onRename(nameDraft);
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

<aside
  class="w-80 shrink-0 bg-base-100 border-r border-base-300 overflow-y-auto flex flex-col"
  aria-label="Flow steps"
  data-testid="flow-steps-pane"
>
  <div class="p-4 border-b border-base-300">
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

  <section class="p-4 flex flex-col gap-2">
    <h2 class="font-semibold">Steps</h2>
    {#if steps.length === 0}
      <p class="text-sm text-base-content/70">This Flow has no steps yet.</p>
    {:else}
      <ol
        class="menu w-full p-0"
        aria-label="Steps"
        data-testid="flow-editor-steps"
      >
        {#each steps as candidate, i (candidate.label)}
          <li
            draggable={!readonly}
            class="border-primary"
            class:opacity-50={dragFrom === i}
            class:border-t-2={dragOver === i &&
              dragFrom !== null &&
              dragFrom > i}
            class:border-b-2={dragOver === i &&
              dragFrom !== null &&
              dragFrom < i}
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
              class:menu-active={i === index}
              aria-current={i === index ? "step" : undefined}
              aria-keyshortcuts={readonly
                ? undefined
                : "Alt+ArrowUp Alt+ArrowDown"}
              title={readonly ? undefined : "Drag, or Alt+↑/↓, to reorder"}
              onclick={() => onSelect(candidate.label)}
              onkeydown={(event) => onStepKeydown(event, i, candidate.label)}
            >
              <span class="badge badge-ghost badge-sm">{i + 1}</span>
              <span class="flex-1 truncate text-left">
                {displayName(candidate)}
              </span>
              {#if candidate.view}
                <span class="text-xs text-base-content/60">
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
  </section>

  {#if !readonly}
    <div class="mt-auto p-4 border-t border-base-300">
      <button
        type="button"
        class="btn btn-sm btn-ghost text-error"
        onclick={onDeleteFlow}
      >
        Delete Flow
      </button>
    </div>
  {/if}
</aside>
