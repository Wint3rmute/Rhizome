<script lang="ts">
  // New Flow (proposal 0008, "Creating a Flow"): a name and the first step's
  // view. A project with no views offers to create one in Modeling instead.
  import type { ResolvedPathname } from "$app/types";
  import FieldLabel from "../../../../../components/FieldLabel.svelte";
  import Modal from "../../../../../components/Modal.svelte";

  interface Props {
    open: boolean;
    /** View labels to pick the first step's view from. */
    views: readonly string[];
    /** Where to create a view when the project has none. */
    modelingHref: ResolvedPathname;
    oncreate: (data: { name: string; view: string }) => void;
    onclose: () => void;
  }

  let { open, views, modelingHref, oncreate, onclose }: Props = $props();

  let name = $state("");
  let view = $state("");

  $effect(() => {
    if (open) {
      name = "";
      view = views[0] ?? "";
    }
  });

  let ready = $derived(name.trim() !== "" && view !== "");

  function create(): void {
    if (ready) oncreate({ name: name.trim(), view });
  }
</script>

<Modal
  {open}
  {onclose}
  title="New Flow"
  testid="new-flow-modal"
  width="md"
  {...views.length > 0
    ? {
        confirm: {
          label: "Create Flow",
          onclick: create,
          disabled: !ready,
          testid: "new-flow-create",
        },
      }
    : {}}
>
  {#if views.length === 0}
    <div class="py-4 flex flex-col gap-3" data-testid="new-flow-no-views">
      <p>
        Every step of a Flow opens a view, and this project has none yet. Create
        one in Modeling first.
      </p>
      <a class="btn btn-primary self-start" href={modelingHref}>
        Create a view in Modeling
      </a>
    </div>
  {:else}
    <div class="py-4 space-y-4">
      <div class="form-control">
        <FieldLabel for="new-flow-name" required>Name</FieldLabel>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          id="new-flow-name"
          type="text"
          bind:value={name}
          placeholder="e.g. Mission signal check"
          class="input input-sm w-full"
          autofocus
          onkeydown={(event) => {
            if (event.key === "Enter") create();
          }}
        />
      </div>
      <div class="form-control">
        <FieldLabel for="new-flow-view" required>First view</FieldLabel>
        <select
          id="new-flow-view"
          bind:value={view}
          class="select select-sm w-full"
        >
          {#each views as label (label)}
            <option value={label}>{label}</option>
          {/each}
        </select>
      </div>
    </div>
  {/if}
</Modal>
