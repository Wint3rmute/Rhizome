<script lang="ts">
  // Confirms deleting a whole Flow (its `flows/<label>.hcl` file). Undo
  // brings it back.
  import Modal from "../../../../../components/Modal.svelte";

  let {
    open,
    name,
    steps,
    ondelete,
    onclose,
  }: {
    open: boolean;
    /** The Flow's display name. */
    name: string;
    steps: number;
    ondelete: () => void;
    onclose: () => void;
  } = $props();
</script>

<Modal
  {open}
  {onclose}
  title="Delete Flow"
  testid="delete-flow-modal"
  width="md"
  danger
  confirm={{
    label: "Delete Flow",
    onclick: ondelete,
    tone: "danger",
    testid: "delete-flow-confirm",
    autofocus: true,
  }}
>
  <p class="py-4">
    Delete the Flow “{name}” and its {steps}
    {steps === 1 ? "step" : "steps"}? Links to it will stop working. Undo
    (Ctrl+Z) brings it back.
  </p>
</Modal>
