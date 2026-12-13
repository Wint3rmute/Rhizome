<script lang="ts">
  // Shows the open request of DialogState (an in-app confirm or prompt) in
  // the shared Modal. Mounted once, in the root layout.
  import Modal from "./Modal.svelte";
  import FieldLabel from "./FieldLabel.svelte";
  import { dialogState } from "../DialogState.svelte";

  let request = $derived(dialogState.current);
  let value = $state("");

  $effect(() => {
    if (request?.kind === "prompt") value = request.initial;
  });

  function submit(): void {
    if (request?.kind === "prompt") dialogState.answer(value);
    else dialogState.answer(true);
  }
</script>

<Modal
  open={request !== null}
  onclose={() => dialogState.answer(null)}
  title={request?.title ?? ""}
  testid="app-dialog"
  width="md"
  danger={request?.kind === "confirm" && request.danger}
  closeLabel="Cancel"
  confirm={{
    label: request?.confirmLabel ?? "OK",
    onclick: submit,
    tone: request?.kind === "confirm" && request.danger ? "danger" : "primary",
    testid: "app-dialog-confirm",
    autofocus: request?.kind === "confirm",
  }}
>
  <div class="py-4 text-sm">
    {#if request?.kind === "confirm"}
      <p>{request.message}</p>
    {:else if request?.kind === "prompt"}
      <FieldLabel for="app-dialog-input">{request.label}</FieldLabel>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        id="app-dialog-input"
        class="input w-full"
        bind:value
        autofocus
        onfocus={(e) => e.currentTarget.select()}
        onkeydown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
        data-testid="app-dialog-input"
      />
    {/if}
  </div>
</Modal>
