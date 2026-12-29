<script lang="ts">
  import type { ConnectPort } from "../../../../../actionLog";
  import FieldLabel from "../../../../../components/FieldLabel.svelte";
  import FieldError from "../../../../../components/FieldError.svelte";
  import { nameProblem } from "../../../../../modelNames";
  import type { PortData } from "../../../../../modelView";
  import PortEditor from "./PortEditor.svelte";

  let {
    heading,
    ports,
    selected,
    peerProtocol,
    outer,
    otherUses,
    readonly,
    onconnect,
    onupdate,
    onrename,
  }: {
    heading: string;
    ports: readonly PortData[];
    selected: string | undefined;
    peerProtocol: string | undefined;
    outer: boolean;
    otherUses: number;
    readonly: boolean;
    onconnect: (spec: ConnectPort) => void;
    onupdate: ((label: string, patch: Partial<PortData>) => void) | undefined;
    onrename: ((label: string, name: string) => void) | undefined;
  } = $props();

  const uid = $props.id();
  // A slash cannot occur in a port label.
  const create = "/new";
  let port = $derived(ports.find((p) => p.label === selected));
  let labels = $derived(ports.map((p) => p.label));
  let creating = $state(false);
  let name = $state("");
  let protocol = $state("");
  let problem = $derived(nameProblem("port", name.trim(), labels));

  function mismatch(p: PortData) {
    return peerProtocol && p.protocol && p.protocol !== peerProtocol;
  }

  function choose(select: HTMLSelectElement) {
    const value = select.value;
    // Keep the model value until the mutation succeeds.
    select.value = selected ?? "";
    creating = value === create;
    if (creating) {
      name = "";
      protocol = peerProtocol ?? "";
    } else if (value !== selected) {
      onconnect({ existing: value });
    }
  }
</script>

<div>
  <FieldLabel for={uid}>Port</FieldLabel>
  <select
    id={uid}
    aria-label="{heading} port"
    class="select select-sm w-full font-mono"
    disabled={readonly}
    value={selected ?? ""}
    onchange={(e) => choose(e.currentTarget)}
  >
    {#if !port}
      <option disabled value={selected ?? ""}>
        {selected ? selected + " (missing)" : "Choose a port"}
      </option>
    {/if}
    {#each ports as candidate (candidate.label)}
      <option value={candidate.label}>
        {candidate.label} · {candidate.protocol || "untyped"}{mismatch(
          candidate,
        )
          ? " (protocol mismatch)"
          : ""}
      </option>
    {/each}
    <option value={create}>+ Create port…</option>
  </select>
</div>
{#if creating && !readonly}
  <form
    class="space-y-2"
    onsubmit={(e) => {
      e.preventDefault();
      if (problem !== undefined) return;
      onconnect({
        new: {
          label: name.trim(),
          ...(outer
            ? { external: true }
            : { protocol: protocol.trim() || undefined }),
        },
      });
    }}
  >
    <FieldLabel for="{uid}-new" required>New port ID</FieldLabel>
    <input
      id="{uid}-new"
      class="input input-sm font-mono w-full"
      bind:value={name}
      required
    />
    {#if name && problem}<FieldError>{problem}</FieldError>{/if}
    {#if !outer}
      <FieldLabel for="{uid}-protocol">Protocol</FieldLabel>
      <input
        id="{uid}-protocol"
        class="input input-sm font-mono w-full"
        bind:value={protocol}
      />
    {/if}
    <p class="text-xs text-muted">
      The new port will be available on every instance of this component.
    </p>
    <button
      class="btn btn-sm btn-primary"
      type="submit"
      disabled={problem !== undefined}
    >
      Create and connect
    </button>
    <button
      class="btn btn-sm btn-ghost"
      type="button"
      onclick={() => (creating = false)}
    >
      Cancel
    </button>
  </form>
{:else if port}
  {const current = $derived(port)}
  <p class="text-xs text-muted">
    {current.roleRaw ?? current.role}{current.inferred ? " · inherited" : ""} · {otherUses ===
    0
      ? "No other connections"
      : otherUses === 1
        ? "1 other connection"
        : otherUses + " other connections"}
  </p>
  {#if mismatch(current)}
    <p class="text-xs text-warning-ink">
      The other endpoint uses {peerProtocol}. The connection has no shared
      protocol.
    </p>
  {/if}
  <details class="space-y-2">
    <summary class="cursor-pointer text-xs font-semibold">
      {readonly ? "Port properties" : "Edit port properties"}
    </summary>
    <p class="text-xs text-muted">
      Renaming or editing this port affects every instance and all connections
      using it.
    </p>
    <PortEditor
      port={current}
      siblingLabels={labels.filter((label) => label !== selected)}
      readonly={readonly || !onupdate || !onrename}
      onupdate={(patch) => onupdate?.(current.label, patch)}
      onrename={(label) => onrename?.(current.label, label)}
    />
  </details>
{/if}
