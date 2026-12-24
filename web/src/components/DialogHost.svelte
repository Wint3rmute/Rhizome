<script lang="ts">
  // Shows the open request of DialogState (an in-app confirm or prompt) in
  // the shared Modal. Mounted once, in the root layout.
  import Modal from "./Modal.svelte";
  import FieldLabel from "./FieldLabel.svelte";
  import VisibilityPicker from "./VisibilityPicker.svelte";
  import { dialogState } from "../DialogState.svelte";
  import type { Visibility } from "../vfs/types";

  let request = $derived(dialogState.current);
  let value = $state("");
  let choice = $state("");
  let visibility = $state<Visibility>();

  $effect(() => {
    if (request?.kind === "prompt") {
      value = request.initial;
    } else if (request?.kind === "choice-prompt") {
      value = request.initial;
      choice = request.initialChoice;
      visibility = request.initialVisibility;
    }
  });

  function submit(): void {
    if (request?.kind === "prompt") dialogState.answer(value);
    else if (request?.kind === "choice-prompt")
      dialogState.answer({ text: value, choice, visibility });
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
      {#if request.details !== undefined && request.details.items.length > 0}
        <div class="mt-3" data-testid="app-dialog-details">
          <p class="font-medium">{request.details.heading}</p>
          <ul class="list mt-1">
            {#each request.details.items as item, i (i)}
              <li class="list-row py-1">{item}</li>
            {/each}
          </ul>
        </div>
      {/if}
    {:else if request?.kind === "prompt" || request?.kind === "choice-prompt"}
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
      {#if request?.kind === "choice-prompt" && request.choices.length > 0}
        <div class="mt-3">
          <FieldLabel for="app-dialog-choice">{request.choiceLabel}</FieldLabel>
          <select
            id="app-dialog-choice"
            class="select w-full"
            bind:value={choice}
            data-testid="app-dialog-choice"
          >
            {#each request.choices as option (option.value)}
              <option value={option.value}>{option.label}</option>
            {/each}
          </select>
        </div>
      {/if}
      {#if visibility !== undefined && request.kind === "choice-prompt"}
        <div class="mt-3">
          <p class="py-1 text-xs font-semibold text-muted">Visibility</p>
          <VisibilityPicker
            value={visibility}
            onchange={(picked) => (visibility = picked)}
          />
        </div>
      {/if}
    {/if}
  </div>
</Modal>
