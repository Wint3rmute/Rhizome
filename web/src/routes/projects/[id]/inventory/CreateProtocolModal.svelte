<script lang="ts">
  import FieldLabel from "../../../../components/FieldLabel.svelte";
  import Modal from "../../../../components/Modal.svelte";
  import { builtin } from "../../../../iconHelper";

  // Creation modal for a protocol: a label, an optional full name and a `leaf`
  // flag. The label is what ports and connections name the protocol by, so it
  // must be unique across protocols and contain no `/`. Chrome mirrors
  // CreateSystemModal; the fields are the protocol's own.
  interface Props {
    isOpen: boolean;
    /** Labels of the protocols already in the model. */
    existingLabels: readonly string[];
    oncreate: (data: {
      label: string;
      full_name: string;
      leaf: boolean;
    }) => void;
    onclose: () => void;
  }

  let { isOpen, existingLabels, oncreate, onclose }: Props = $props();

  let label = $state("");
  let fullName = $state("");
  let leaf = $state(false);

  $effect(() => {
    if (isOpen) {
      label = "";
      fullName = "";
      leaf = false;
    }
  });

  let trimmed = $derived(label.trim());
  let problem = $derived.by<string | null>(() => {
    if (trimmed === "") return null;
    if (trimmed.includes("/")) return "A protocol label cannot contain “/”.";
    if (existingLabels.includes(trimmed)) {
      return `A protocol named “${trimmed}” already exists.`;
    }
    return null;
  });
  let canCreate = $derived(trimmed !== "" && problem === null);

  function handleCreate() {
    if (!canCreate) return;
    oncreate({ label: trimmed, full_name: fullName.trim(), leaf });
  }
</script>

<Modal
  open={isOpen}
  {onclose}
  title="Create New Protocol"
  testid="create-protocol-modal"
>
  {#snippet heading()}<span class="text-primary">+</span> Create New Protocol{/snippet}

  <div class="overflow-y-auto flex-1 py-4 pr-1 flex flex-col gap-3">
    <div class="form-control">
      <FieldLabel for="new-proto-name" required>Label</FieldLabel>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        id="new-proto-name"
        type="text"
        bind:value={label}
        placeholder="e.g. uart, can, http"
        class="input input-sm w-full font-medium"
        autofocus
        onkeydown={(e) => {
          if (e.key === "Enter") handleCreate();
        }}
      />
      {#if problem !== null}
        <p
          class="text-xs text-error-ink mt-1"
          data-testid="create-protocol-problem"
        >
          {problem}
        </p>
      {/if}
    </div>

    <div class="form-control">
      <FieldLabel for="new-proto-full-name">Full name</FieldLabel>
      <input
        id="new-proto-full-name"
        type="text"
        bind:value={fullName}
        placeholder="e.g. Universal asynchronous receiver-transmitter"
        class="input input-sm w-full"
      />
    </div>

    <label class="label cursor-pointer justify-start gap-2 py-0">
      <input
        id="new-proto-leaf"
        type="checkbox"
        class="checkbox checkbox-sm"
        bind:checked={leaf}
      />
      <span class="label-text text-sm">
        Leaf: concrete enough to need no further realization
      </span>
    </label>
  </div>

  {#snippet actions()}
    <button onclick={onclose} class="btn btn-sm btn-ghost">Cancel</button>
    <button
      onclick={handleCreate}
      disabled={!canCreate}
      class="btn btn-sm btn-primary"
    >
      Create Protocol
    </button>
  {/snippet}
</Modal>
