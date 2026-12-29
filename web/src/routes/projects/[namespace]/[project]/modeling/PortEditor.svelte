<script lang="ts">
  import CheckboxField from "../../../../../components/CheckboxField.svelte";
  import FieldError from "../../../../../components/FieldError.svelte";
  import FieldLabel from "../../../../../components/FieldLabel.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import type { PortData } from "../../../../../modelView";
  import { nameProblem } from "../../../../../modelNames";

  /**
   * One port's editor card: name, protocol, role, External and Required, and
   * a delete button. Shared by the node inspector (every port of the selected
   * component) and the connection inspector (the port at each end).
   */
  interface Props {
    port: PortData;
    /** Names of the component's other ports, which this one may not take. */
    siblingLabels: readonly string[];
    /** Writes protocol, role, External or Required. */
    onupdate: (patch: Partial<PortData>) => void;
    /** Renames the port, called only with a name that passed validation. */
    onrename: (newLabel: string) => void;
    ondelete?: () => void;
    /**
     * Why the port cannot be deleted here. The delete button stays, disabled,
     * with this as its tooltip.
     */
    deleteDisabledReason?: string | undefined;
    /** Freezes every control. */
    readonly?: boolean;
  }

  let {
    port,
    siblingLabels,
    onupdate,
    onrename,
    ondelete,
    deleteDisabledReason = undefined,
    readonly = false,
  }: Props = $props();

  const closeIcon = builtin("x");
  // Ties each field label to its control, unique per port on the page.
  const uid = $props.id();

  // Why the name field's value cannot be the port's name. Shown under the
  // field; the value stays so the user can fix it (Escape puts the current
  // name back).
  let nameError = $state<string | null>(null);

  function commitName(input: HTMLInputElement): void {
    const name = input.value.trim();
    if (name === port.label) {
      input.value = port.label;
      nameError = null;
      return;
    }
    const problem = nameProblem("port", name, siblingLabels);
    if (problem !== undefined) {
      nameError = problem;
      return;
    }
    nameError = null;
    // Show the model's name until it reloads: a refused rename (reported as
    // a toast) then leaves the field matching the model.
    input.value = port.label;
    onrename(name);
  }

  function cancelName(input: HTMLInputElement): void {
    input.value = port.label;
    nameError = null;
  }
</script>

<!-- One flat group, no card: the inspector is the surface, and ports are
     separated from each other by hairlines in the list around them. A
     fieldset so `readonly` freezes every control at once. -->
<fieldset
  class="min-w-0 m-0 border-0 p-0 space-y-2"
  disabled={readonly}
  data-testid="port-editor"
>
  {#if !ondelete}<FieldLabel for="{uid}-name">Port ID</FieldLabel>{/if}
  <div class="flex items-center gap-2">
    <input
      type="text"
      id="{uid}-name"
      value={port.label}
      onchange={(e) => commitName(e.currentTarget)}
      onkeydown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") cancelName(e.currentTarget);
      }}
      class={[
        "input input-sm font-mono font-semibold flex-1 min-w-0",
        nameError !== null && "input-error",
      ]}
      aria-label="Port name"
      aria-invalid={nameError !== null}
      placeholder="Port name"
    />
    {#if port.inferred}
      <span
        class="badge badge-ghost badge-xs shrink-0"
        title={port.inferredFrom !== undefined
          ? `Proxy port: inherits ${port.inferredFrom.owner}/${port.inferredFrom.port}. Edit the terminal port or remove the delegation edge to change it.`
          : "Proxy port: inherits its type from the delegation target."}
      >
        proxy
      </span>
    {/if}
    {#if ondelete}
      <!-- A disabled button shows no tooltip, so the reason sits on a wrapper. -->
      <span class="shrink-0" title={deleteDisabledReason ?? "Delete port"}>
        <button
          onclick={ondelete}
          class="btn btn-sm btn-ghost btn-square text-error-ink"
          aria-label="Delete port"
          disabled={deleteDisabledReason !== undefined}
        >
          <Icon icon={closeIcon} class="h-3.5 w-3.5" />
        </button>
      </span>
    {/if}
  </div>
  {#if nameError !== null}
    <FieldError data-testid="port-name-error">{nameError}</FieldError>
  {/if}
  {#if port.inferred}
    <p class="text-xs text-muted">
      Inherits <span class={[port.inferredFrom !== undefined && "font-mono"]}>
        {port.inferredFrom !== undefined
          ? `${port.inferredFrom.owner}/${port.inferredFrom.port}`
          : "its delegation target"}
      </span> — protocol and role are read-only here.
    </p>
  {/if}

  <div class="grid grid-cols-2 gap-2">
    <div class="form-control min-w-0">
      <FieldLabel for="{uid}-protocol">Protocol</FieldLabel>
      <input
        id="{uid}-protocol"
        type="text"
        value={port.protocol || ""}
        data-testid="node-inspector-port-protocol"
        disabled={port.inferred === true}
        title={port.inferred === true
          ? "Inherited from the delegation target — read-only here."
          : undefined}
        onchange={(e) => onupdate({ protocol: e.currentTarget.value.trim() })}
        class="input input-sm font-mono w-full"
        placeholder="e.g. spi, http"
      />
    </div>
    <div class="form-control min-w-0">
      <FieldLabel for="{uid}-role">Role</FieldLabel>
      <select
        id="{uid}-role"
        value={port.role || "peer"}
        data-testid="node-inspector-port-role"
        disabled={port.inferred === true}
        title={port.inferred === true
          ? "Inherited from the delegation target — read-only here."
          : undefined}
        onchange={(e) =>
          onupdate({
            role: e.currentTarget.value as "provider" | "consumer" | "peer",
          })}
        class="select select-sm w-full"
      >
        <option value="provider">Provider</option>
        <option value="consumer">Consumer</option>
        <option value="peer">Peer</option>
      </select>
    </div>
  </div>

  <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
    <CheckboxField
      label="External (Boundary)"
      size="xs"
      checked={Boolean(port.external)}
      onchange={(e) => onupdate({ external: e.currentTarget.checked })}
    />

    <CheckboxField
      label="Required"
      size="xs"
      checked={port.required !== false}
      onchange={(e) => onupdate({ required: e.currentTarget.checked })}
    />
  </div>
</fieldset>
