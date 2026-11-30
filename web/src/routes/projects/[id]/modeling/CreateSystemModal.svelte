<script lang="ts">
  import FieldLabel from "../../../../components/FieldLabel.svelte";
  import Modal from "../../../../components/Modal.svelte";
  // Creation modal for a top-level system: a name and nothing else. Systems
  // carry no ports, children or visual attributes in the schema, so there is
  // no inspector to show — this mirrors CreateComponentModal's chrome
  // (backdrop, header, autofocused name field, Cancel/Create) in a
  // single-field form.
  interface Props {
    isOpen: boolean;
    oncreate: (label: string) => void;
    onclose: () => void;
  }

  let { isOpen, oncreate, onclose }: Props = $props();

  let label = $state("");

  $effect(() => {
    if (isOpen) label = "";
  });

  function handleCreate() {
    const trimmed = label.trim();
    if (!trimmed) return;
    oncreate(trimmed);
  }
</script>

<Modal
  open={isOpen}
  {onclose}
  title="Create New System"
  testid="create-system-modal"
>
  {#snippet heading()}<span class="text-primary">+</span> Create New System{/snippet}
  <div class="overflow-y-auto flex-1 py-4 pr-1">
    <div class="form-control">
      <FieldLabel for="new-sys-name" required>System Name</FieldLabel>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        id="new-sys-name"
        type="text"
        bind:value={label}
        placeholder="e.g. quadcopter, ground-control"
        class="input input-sm w-full font-medium"
        autofocus
        onkeydown={(e) => {
          if (e.key === "Enter" && label.trim()) {
            handleCreate();
          }
        }}
      />
    </div>
  </div>

  {#snippet actions()}
    <button onclick={onclose} class="btn btn-sm btn-ghost">Cancel</button>
    <button
      onclick={handleCreate}
      disabled={!label.trim()}
      class="btn btn-sm btn-primary"
    >
      Create System
    </button>
  {/snippet}
</Modal>
