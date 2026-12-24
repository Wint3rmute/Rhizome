<script lang="ts">
  import ComponentIcon from "../../../../../components/ComponentIcon.svelte";
  import EntityHeader from "../../../../../components/EntityHeader.svelte";
  import Tag from "../../../../../components/Tag.svelte";
  import StatusBadge from "../../../../../components/StatusBadge.svelte";
  import FieldLabel from "../../../../../components/FieldLabel.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import IconButton from "../../../../../components/IconButton.svelte";
  import type {
    ConnectionPatch,
    ConnectionRef,
  } from "../../../../../actionLog";
  import {
    connectionByRef,
    connectionRefKey,
    REALIZATION_FITS,
    type ConnectionData,
    type PortData,
    type ProtocolData,
    type RealizationCandidate,
    type RealizationFit,
  } from "../../../../../modelView";
  import { keyWithinRoot } from "../../../../../modelKeys";
  import { inventoryProtocolHref } from "../inventory/protocolLink";
  import { builtin } from "../../../../../iconHelper";
  const removeIcon = builtin("x");
  import { nameProblem } from "../../../../../modelNames";
  import TagInput from "../../../../../components/TagInput.svelte";
  import PortEditor from "./PortEditor.svelte";

  /** Which end of the connection a port edit is for. */
  type ConnectionEnd = "from" | "to";

  interface Props {
    /** The project the inspector belongs to, for the protocol deep link. */
    projectId: string | null;
    /** The connection being inspected. */
    connection: ConnectionData;
    /** Every connection in the model, to resolve realization targets. */
    connections: readonly ConnectionData[];
    /** The connections that can be added as realizations, best fit first. */
    candidates: readonly RealizationCandidate[];
    /** Labels of the components at each end. */
    fromLabel: string;
    toLabel: string;
    /** Lucide icon names of the endpoint components, drawn before the labels. */
    fromIcon?: string | undefined;
    toIcon?: string | undefined;
    /**
     * Every port of the component at each end. The connection's own port is
     * edited in place; the others are the names it may not take.
     */
    fromPorts?: readonly PortData[];
    toPorts?: readonly PortData[];
    /**
     * Writes protocol, role, External or Required of the port at one end.
     * Absent, the endpoint ports are shown read-only.
     */
    onupdateport?: (
      end: ConnectionEnd,
      label: string,
      patch: Partial<PortData>,
    ) => void;
    /** Renames the port at one end, rewriting every connection ending on it. */
    onrenameport?: (
      end: ConnectionEnd,
      label: string,
      newLabel: string,
    ) => void;
    /**
     * True when the connection lives in a reusable component, so an edit also
     * reaches every copy of it in the instances.
     */
    sharedWithCopies: boolean;
    /** The protocol both endpoints share, when there is one. */
    protocol: ProtocolData | undefined;
    /** Why there is no protocol, shown in place of the protocol fields. */
    protocolReason: string | undefined;
    /** How many other connections and ports use the protocol. */
    protocolUsage: { connections: number; ports: number } | undefined;
    /** Labels of the connections placed in the open view. */
    placedLabels: readonly string[];
    onupdate: (patch: ConnectionPatch) => void;
    /** Renames the connection (its HCL label). */
    onrename?: (newLabel: string) => void;
    /**
     * Swaps the connection's `from` and `to` ends. The button is hidden when
     * absent.
     */
    onreverse?: () => void;
    /** Selects a connection on the canvas. */
    onselect: (ref: ConnectionRef) => void;
    ondelete: () => void;
    /**
     * Disables every mutating control (inputs, realization add/remove,
     * delete) but leaves navigation live: the "Show" row buttons and the
     * "Edit protocol" link keep working.
     */
    readonly?: boolean;
  }

  // Which file each panel's attributes are written to, named the way the user
  // would: the model file. The inspector does not know which view is open.
  const SCOPE_FILE = { model: "main.hcl" };

  let {
    projectId,
    connection,
    connections,
    candidates,
    fromLabel,
    toLabel,
    fromIcon = undefined,
    toIcon = undefined,
    fromPorts = [],
    toPorts = [],
    onupdateport = undefined,
    onrenameport = undefined,
    sharedWithCopies,
    protocol,
    protocolReason,
    protocolUsage,
    placedLabels,
    onupdate,
    onrename = undefined,
    onreverse = undefined,
    onselect,
    ondelete,
    readonly = false,
  }: Props = $props();

  // Editable fields mirror the model until committed. Committing on blur keeps
  // one undo step per edit, and an unchanged value writes nothing.
  let editFullName = $state("");

  // Tags on any connection in the model, offered as completions.
  let knownTags = $derived(
    [...new Set(connections.flatMap((other) => other.tags))].sort(),
  );
  let editLevel = $state(0);

  $effect(() => {
    editFullName = connection.full_name;
    editLevel = connection.level;
  });

  // Why the name field's value cannot be the connection's name, shown under
  // the field. The value stays so the user can fix it (Escape puts the
  // current name back).
  let nameError = $state<string | null>(null);

  $effect(() => {
    // A different (or renamed) connection starts with a clean field.
    void connection.ref.label;
    nameError = null;
  });

  function commitName(input: HTMLInputElement): void {
    const current = connection.ref.label;
    const name = input.value.trim();
    if (name === current) {
      input.value = current;
      nameError = null;
      return;
    }
    const taken = connections
      .map((other) => other.ref.label)
      .filter((label) => label !== current);
    const problem = nameProblem("connection", name, taken);
    if (problem !== undefined) {
      nameError = problem;
      return;
    }
    nameError = null;
    // Show the model's name until it reloads: a refused rename (reported as
    // a toast) then leaves the field matching the model.
    input.value = current;
    onrename?.(name);
  }

  function cancelName(input: HTMLInputElement): void {
    input.value = connection.ref.label;
    nameError = null;
  }

  function commitFullName(): void {
    if (editFullName === connection.full_name) return;
    onupdate({ full_name: editFullName });
  }

  function commitLevel(): void {
    if (!Number.isInteger(editLevel) || editLevel === connection.level) return;
    onupdate({ level: editLevel });
  }

  let realizedRows = $derived(
    connection.realized_by.map((ref) => {
      const target = connectionByRef(connections, ref);
      return {
        ref,
        found: target !== undefined,
        protocol: target?.protocol,
        complete: target?.complete ?? false,
        placed: placedLabels.includes(ref.label),
      };
    }),
  );

  // The candidates under a heading each, so the hops that lead from one end to
  // the other come before the rest of the model.
  let candidateGroups = $derived(
    REALIZATION_FITS.map((fit) => ({
      heading: fitHeading(fit),
      connections: candidates
        .filter((candidate) => candidate.fit === fit)
        .map((candidate) => candidate.connection),
    })).filter((group) => group.connections.length > 0),
  );

  function fitHeading(fit: RealizationFit): string {
    switch (fit) {
      case "completes_route":
        return "Completes the route";
      case "continues_route":
        return "Continues the route";
      case "elsewhere":
        return "Other connections";
      case "cannot_carry":
        return `Cannot carry ${protocol?.label ?? "this protocol"}`;
    }
  }

  /** A candidate as the picker lists it: what it is called and what it links. */
  function candidateLabel({ ref, from, to }: ConnectionData): string {
    return `${ref.label}: ${keyWithinRoot(from)} → ${keyWithinRoot(to)}`;
  }

  function addRealization(key: string): void {
    const target = candidates.find(
      (candidate) => connectionRefKey(candidate.connection.ref) === key,
    );
    if (target === undefined) return;
    onupdate({
      realized_by: [...connection.realized_by, target.connection.ref],
    });
  }

  function removeRealization(key: string): void {
    onupdate({
      realized_by: connection.realized_by.filter(
        (ref) => connectionRefKey(ref) !== key,
      ),
    });
  }

  function refLabel(ref: ConnectionRef): string {
    return ref.scopePath === "" ? ref.label : `${ref.label} (${ref.scopePath})`;
  }

  // Endpoint component icons, resolved the same way as the component tree
  // (`ComponentHierarchyTree`): a Lucide name to its drawable SVG elements.
  // Missing/unknown names draw nothing, keeping the label's left edge straight.

  const reverseIcon = builtin("arrow-down-up");

  // Each end as the inspector draws it: the component, and the port the
  // connection ends on (`port` undefined when the component does not declare
  // it, `portLabel` undefined when the connection ends on the component
  // itself).
  let ends = $derived(
    (
      [
        ["from", "From", fromLabel, fromIcon, connection.from_port, fromPorts],
        ["to", "To", toLabel, toIcon, connection.to_port, toPorts],
      ] as const
    ).map(([end, heading, label, icon, portLabel, ports]) => ({
      end,
      heading,
      label,
      icon,
      portLabel,
      port:
        portLabel === undefined
          ? undefined
          : ports.find((port) => port.label === portLabel),
      siblingLabels: ports
        .map((port) => port.label)
        .filter((other) => other !== portLabel),
    })),
  );

  let roleSummary = $derived(
    protocol === undefined || protocol.roles.length === 0
      ? "any"
      : protocol.roles.join(", "),
  );
</script>

<div class="space-y-4 text-sm" data-testid="connection-inspector">
  <div>
    <EntityHeader
      kind="Connection"
      name={connection.ref.label}
      label="Connection name"
      title="Rename the connection (Enter to save, Escape to cancel)"
      level={4}
      disabled={readonly || onrename === undefined}
      error={nameError}
      inputTestid="connection-name-input"
      errorTestid="connection-name-error"
      oncommit={commitName}
      oncancel={cancelName}
    >
      {#snippet badges()}
        {#if connection.isDelegation}
          <Tag
            tone="quiet"
            class="shrink-0"
            title="Delegation edge: forwards the boundary dot inward to a child port. Draws with an arrowhead showing flow direction and only when both ends are placed."
          >
            Delegation
          </Tag>
        {/if}
      {/snippet}
    </EntityHeader>
    {#if connection.isDelegation}
      <p class="text-xs text-muted mt-1">
        Forwards a boundary dot inward — arrow shows flow (provider outward,
        consumer inward). Delegation edges never take
        <span class="font-mono">realized_by</span> (E019).
      </p>
    {/if}
  </div>

  <div class="space-y-3 text-xs">
    <!-- Each end flat on the inspector, the two split by a hairline: the
         component, then its port's fields. -->
    <div class="divide-y divide-base-300 [&>*]:py-3 [&>*:first-child]:pt-0">
      {#each ends as e (e.end)}
        <div class="space-y-2" data-testid="connection-{e.end}">
          <div class="flex items-center gap-1.5 min-w-0 font-mono">
            <span class="text-muted">{e.heading}:</span>
            <ComponentIcon icon={e.icon} defaultClass="text-muted" />
            <span
              class="font-semibold truncate"
              data-testid="connection-{e.end}-component"
            >
              {e.label}
            </span>
          </div>
          {#if e.port !== undefined}
            {const port = $derived(e.port)}
            <PortEditor
              {port}
              siblingLabels={e.siblingLabels}
              readonly={readonly || onupdateport === undefined}
              onupdate={(patch) => onupdateport?.(e.end, port.label, patch)}
              onrename={(newLabel) =>
                onrenameport?.(e.end, port.label, newLabel)}
              ondelete={() => {}}
              deleteDisabledReason="This connection ends on the port. Delete the connection first."
            />
          {:else if e.portLabel !== undefined}
            <p class="text-muted">
              Port <span class="font-mono font-semibold">{e.portLabel}</span> is
              not declared on <span class="font-mono">{e.label}</span>.
            </p>
          {:else}
            <p class="text-muted">
              Ends on the component itself, not on one of its ports.
            </p>
          {/if}
        </div>
      {/each}
    </div>
    {#if onreverse !== undefined}
      <button
        class="btn btn-xs btn-outline w-full"
        disabled={readonly}
        title="Swap From and To, flipping the direction of the data flow"
        data-testid="reverse-connection"
        onclick={() => onreverse()}
      >
        <Icon icon={reverseIcon} class="w-3.5 h-3.5" />
        Reverse direction
      </button>
    {/if}
  </div>

  <!--
    Three panels. The protocol is shared by everything that uses it and is
    read-only here. The connection's own fields and its realization are written
    to the system model. The side pickers are written to the open view only.
    Each heading names its file on hover, like the node inspector.
  -->
  <div class="space-y-2" data-testid="protocol-attributes">
    <span
      class="tooltip tooltip-right block w-fit text-[10px] font-semibold text-muted"
      data-testid="protocol-attributes-heading"
      data-tip={protocol === undefined
        ? `Defined by the protocol in ${SCOPE_FILE.model} — shared by every connection and port that uses it`
        : `Defined by protocol ${protocol.label} in ${SCOPE_FILE.model} — shared by every connection and port that uses it`}
    >
      Protocol
    </span>
    {#if protocol !== undefined}
      <div class="flex items-center justify-between">
        <span class="font-mono font-semibold">{protocol.label}</span>

        <a
          class="badge badge-ghost"
          href={inventoryProtocolHref(projectId, protocol.label)}
          data-testid="edit-protocol-link"
        >
          Edit protocol
        </a>

        {#if protocol.leaf}
          <Tag size="xs" tone="quiet">leaf</Tag>
        {/if}
      </div>
      {#if protocol.full_name !== ""}
        <div>{protocol.full_name}</div>
      {/if}
      <div class="text-xs text-muted">
        Roles: <span class="font-mono">{roleSummary}</span>
      </div>
      <div class="text-xs text-muted">
        Can carry:
        <span class="font-mono">
          {protocol.encapsulates.length === 0
            ? "nothing"
            : protocol.encapsulates.join(", ")}
        </span>
      </div>
      {#if protocolUsage !== undefined}
        <div class="text-xs text-muted">
          Used by {protocolUsage.connections} other
          {protocolUsage.connections === 1 ? "connection" : "connections"} and
          {protocolUsage.ports}
          {protocolUsage.ports === 1 ? "port" : "ports"}.
        </div>
      {/if}
    {:else}
      <p class="text-xs text-muted" data-testid="protocol-reason">
        {protocolReason ?? "No protocol is shared by the endpoints."}
      </p>
    {/if}
  </div>

  <div class="divider my-1"></div>

  <div class="space-y-2" data-testid="connection-attributes">
    <span
      class="tooltip tooltip-right block w-fit text-[10px] font-semibold text-muted"
      data-testid="connection-attributes-heading"
      data-tip={sharedWithCopies
        ? `Written to ${SCOPE_FILE.model} — applies to this connection and to its copies in every instance`
        : `Written to ${SCOPE_FILE.model} — applies to this connection only`}
    >
      Connection
    </span>

    <div class="form-control">
      <FieldLabel for="conn-full-name-input">Full name</FieldLabel>
      <input
        id="conn-full-name-input"
        type="text"
        bind:value={editFullName}
        onblur={commitFullName}
        disabled={readonly}
        class="input input-sm w-full"
      />
    </div>

    <div class="form-control">
      <FieldLabel for="conn-tags-input">Tags</FieldLabel>
      <TagInput
        id="conn-tags-input"
        tags={connection.tags}
        {knownTags}
        disabled={readonly}
        onchange={(tags) => onupdate({ tags })}
      />
    </div>

    <div class="form-control">
      <FieldLabel for="conn-level-input">Level</FieldLabel>
      <input
        id="conn-level-input"
        type="number"
        step="1"
        bind:value={editLevel}
        onchange={commitLevel}
        disabled={readonly}
        class="input input-sm w-full"
      />
    </div>

    <div class="space-y-2 pt-1" data-testid="realization">
      <div class="flex items-center justify-between">
        <span class="panel-section-title"> Realization </span>
        <StatusBadge
          size="xs"
          status={connection.complete ? "success" : "warning"}
          data-testid="realization-status"
        >
          {connection.complete ? "complete" : "incomplete"}
        </StatusBadge>
      </div>
      {#if !connection.complete && connection.blocking !== undefined}
        <p class="text-xs text-muted">
          Blocked by <span class="font-mono">
            {refLabel(connection.blocking)}
          </span>
        </p>
      {/if}

      {#if connection.isDelegation}
        <p class="text-xs text-muted" data-testid="delegation-note">
          A delegation edge relates a port to a port within one component, not a
          connection to a connection — there is nothing to realize here.
        </p>
      {:else if protocol?.leaf}
        <p class="text-xs text-muted" data-testid="leaf-note">
          <span class="font-mono">{protocol.label}</span> is a leaf protocol, so this
          connection needs no realization.
        </p>
      {/if}

      {#if realizedRows.length > 0}
        <ul class="space-y-1" data-testid="realized-by-list">
          {#each realizedRows as row (connectionRefKey(row.ref))}
            <li
              class="flex items-center gap-1.5 text-xs"
              data-testid="realized-by-row"
            >
              <span class="font-mono truncate">{refLabel(row.ref)}</span>
              {#if row.protocol}
                <Tag size="xs" tone="quiet">{row.protocol}</Tag>
              {/if}
              {#if row.found}
                <StatusBadge
                  size="xs"
                  status={row.complete ? "success" : "warning"}
                >
                  {row.complete ? "complete" : "incomplete"}
                </StatusBadge>
              {:else}
                <StatusBadge size="xs" status="error">unresolved</StatusBadge>
              {/if}
              <button
                class="btn btn-xs btn-ghost ml-auto"
                aria-label="Select {row.ref.label} on canvas"
                title={row.placed
                  ? "Select on canvas"
                  : "Not placed in this view"}
                disabled={!row.placed}
                onclick={() => onselect(row.ref)}
              >
                Show
              </button>
              <IconButton
                icon={removeIcon}
                label="Remove realization {row.ref.label}"
                title="Remove realization"
                tone="danger"
                disabled={readonly}
                onclick={() => removeRealization(connectionRefKey(row.ref))}
              />
            </li>
          {/each}
        </ul>
      {/if}

      {#if !connection.isDelegation && !protocol?.leaf}
        <select
          class="select select-xs w-full"
          aria-label="Add realization"
          disabled={readonly || candidates.length === 0}
          onchange={(event) => {
            const value = event.currentTarget.value;
            event.currentTarget.value = "";
            if (value !== "") addRealization(value);
          }}
        >
          <option value="">Add realization…</option>
          <!-- Headings are disabled options, not an `<optgroup>`, for the
               reason given in WarningLevelSelect. -->
          {#each candidateGroups as group (group.heading)}
            <option class="menu-title" value="" disabled>
              {group.heading}
            </option>
            {#each group.connections as other (connectionRefKey(other.ref))}
              <option value={connectionRefKey(other.ref)}>
                {candidateLabel(other)}
              </option>
            {/each}
          {/each}
        </select>
      {/if}
    </div>
  </div>

  <div class="divider my-2"></div>
  <button
    class="btn btn-xs btn-outline btn-error w-full"
    disabled={readonly}
    onclick={() => ondelete()}
  >
    Delete connection
  </button>
</div>
