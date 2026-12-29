<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Occurrence } from "../connections/breakdown";
  import RealizationTimeline from "../connections/RealizationTimeline.svelte";
  import AccordionItem from "../../../../../components/AccordionItem.svelte";
  import ComponentIcon from "../../../../../components/ComponentIcon.svelte";
  import EntityHeader from "../../../../../components/EntityHeader.svelte";
  import Tag from "../../../../../components/Tag.svelte";
  import FieldLabel from "../../../../../components/FieldLabel.svelte";
  import Icon from "../../../../../components/Icon.svelte";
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
  import { connectionHref } from "../connections/connectionLink";
  import { builtin } from "../../../../../iconHelper";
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
    /** Labels of the connections that the open view draws. */
    shownLabels: readonly string[];
    onupdate: (patch: ConnectionPatch) => void;
    /** Renames the connection (its HCL label). */
    onrename?: (newLabel: string) => void;
    /**
     * Swaps the connection's `from` and `to` ends. The button is hidden when
     * absent.
     */
    onreverse?: () => void;
    /** Selects a connection on the canvas. */
    onselect?: (ref: ConnectionRef) => void;
    ondelete: () => void;
    /**
     * Disables every mutating control (inputs, realization add/remove,
     * delete) but leaves navigation live: "Show on canvas" and the "Edit
     * protocol" link keep working.
     */
    readonly?: boolean;
    route?: { steps: Occurrence[]; keys: readonly string[] } | undefined;
    inspectHop?: (node: Occurrence) => void;
    previewHop?: ((node: Occurrence | undefined) => void) | undefined;
    context?: Snippet;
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
    shownLabels,
    onupdate,
    onrename = undefined,
    onreverse = undefined,
    onselect,
    ondelete,
    readonly = false,
    route,
    inspectHop,
    previewHop,
    context,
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

  // How far a connection is realized, as this panel words and draws it.
  const COMPLETE = {
    word: "Complete",
    icon: "check",
    ink: "text-success-ink",
  };
  const INCOMPLETE = {
    word: "Incomplete",
    icon: "triangle-exclamation-point",
    ink: "text-warning-ink",
  };
  const UNRESOLVED = {
    word: "Unresolved",
    icon: "x",
    ink: "text-error-ink",
  };

  function completeness(target: ConnectionData | undefined) {
    if (target === undefined) return UNRESOLVED;
    return target.complete ? COMPLETE : INCOMPLETE;
  }

  let realizedRows = $derived(
    connection.realized_by.map((ref) => {
      const target = connectionByRef(connections, ref);
      return {
        ref,
        target,
        state: completeness(target),
        shown: shownLabels.includes(ref.label),
      };
    }),
  );

  // Opens one realization at a time.
  const accordion = $props.id();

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

  /** A connection's path in its system: `router/bridge`, or just `cable-1`. */
  function refPath({ scopePath, label }: ConnectionRef): string {
    return keyWithinRoot(`${scopePath}/${label}`);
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

<!-- Two names in a pane that may be too narrow for both: the line wraps after
     the arrow before it breaks a name. -->
{#snippet fromTo(from: string, to: string)}
  <span class="inline-block">{from} →</span>
  <span class="inline-block">{to}</span>
{/snippet}

<!-- What a closed row leaves out. An incomplete connection says here what it is
     missing. -->
{#snippet realizationFacts({ target, state }: (typeof realizedRows)[number])}
  {#if target !== undefined && target.full_name !== ""}
    <p>{target.full_name}</p>
  {/if}
  <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
    <dt class="text-muted">Status</dt>
    <dd>{state.word}</dd>
    {#if target !== undefined}
      {#if target.blocking !== undefined}
        <dt class="text-muted">Blocked by</dt>
        <dd class="font-mono wrap-anywhere">{refPath(target.blocking)}</dd>
      {/if}
      <dt class="text-muted">Protocol</dt>
      {#if target.protocol === undefined}
        <dd>not defined</dd>
      {:else}
        <dd class="font-mono wrap-anywhere">{target.protocol}</dd>
      {/if}
      {#if target.from_port !== undefined || target.to_port !== undefined}
        <dt class="text-muted">Ports</dt>
        <dd class="font-mono wrap-anywhere">
          {@render fromTo(
            target.from_port ?? "no port",
            target.to_port ?? "no port",
          )}
        </dd>
      {/if}
      {#if target.realized_by.length > 0}
        <dt class="text-muted">Realized by</dt>
        {#each target.realized_by as ref (connectionRefKey(ref))}
          <dd class="col-start-2 font-mono wrap-anywhere">{refPath(ref)}</dd>
        {/each}
      {:else if !target.complete && target.protocol !== undefined}
        <dt class="text-muted">Realized by</dt>
        <dd>nothing yet</dd>
      {/if}
    {/if}
  </dl>
{/snippet}

{#snippet rowDetails(row: (typeof realizedRows)[number])}
  {@render realizationFacts(row)}
  <div class="flex flex-wrap items-center gap-2">
    {#if row.shown}
      <button
        class="btn btn-xs btn-outline"
        onclick={() => onselect?.(row.ref)}
      >
        Show on canvas
      </button>
    {:else}
      <span class="text-muted">Not in this view</span>
    {/if}
    <button
      class="btn btn-xs btn-ghost ms-auto -me-2 text-error-ink"
      aria-label="Remove realization {row.ref.label}"
      disabled={readonly}
      onclick={() => removeRealization(connectionRefKey(row.ref))}
    >
      Remove
    </button>
  </div>
{/snippet}
{#snippet canvasDetails(node: Occurrence)}
  {const row = $derived(
    realizedRows.find(
      (r) => connectionRefKey(r.ref) === connectionRefKey(node.entry.ref),
    ),
  )}
  {#if row}{@render rowDetails(row)}{/if}
{/snippet}
{#snippet realization()}
  <div class="space-y-2 pt-1" data-testid="realization">
    {const state = $derived(completeness(connection))}
    <div class="flex items-center justify-between">
      <div class="flex flex-wrap items-center gap-2">
        <span class="panel-section-title"> Realization </span>
        {#if !inspectHop && projectId && !connection.isDelegation}
          <a
            class="inline-flex items-center gap-0.5 text-xs text-(--accent) hover:underline"
            aria-label="Open connection breakdown"
            href={connectionHref(
              projectId,
              connection.ref,
              connections.some(
                (c) =>
                  c.ref.label === connection.ref.label &&
                  c.ref.scopePath !== connection.ref.scopePath,
              ),
            )}
          >
            Breakdown <Icon icon={builtin("arrow-up-right")} class="size-3.5" />
          </a>
        {/if}
      </div>
      <span
        class="flex items-center gap-1 text-xs {state.ink}"
        data-testid="realization-status"
      >
        <Icon icon={builtin(state.icon)} class="h-3.5 w-3.5" />
        {state.word}
      </span>
    </div>
    {#if !connection.complete && connection.blocking !== undefined}
      <p class="text-xs text-muted">
        Blocked by <span class="font-mono wrap-anywhere">
          {refPath(connection.blocking)}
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

    {@render context?.()}
    {#if route && route.steps.length}
      {#if route.steps.length > 1}<span class="text-xs text-muted">
          {route.steps.length} hops
        </span>{/if}
      <RealizationTimeline
        {...route}
        {readonly}
        preview={previewHop}
        details={inspectHop ? undefined : canvasDetails}
        select={(node) =>
          inspectHop ? inspectHop(node) : onselect?.(node.entry.ref)}
        remove={(node) => removeRealization(connectionRefKey(node.entry.ref))}
      />
    {:else if realizedRows.length > 0}
      <!-- Another connection starts with every row closed. The list cancels
             the pane's padding, so its hairlines run from edge to edge. -->
      {#key connectionRefKey(connection.ref)}
        <ul
          class="-mx-4 my-3 divide-y divide-line border-y border-line text-xs"
          data-testid="realized-by-list"
        >
          {#each realizedRows as row (connectionRefKey(row.ref))}
            <AccordionItem
              icon={row.state.icon}
              iconClass={row.state.ink}
              size="sm"
              {accordion}
              testid="realized-by-row"
            >
              {#snippet summary()}
                <span class="sr-only">{row.state.word}</span>
                <span class="block font-mono font-medium wrap-anywhere">
                  {refPath(row.ref)}
                </span>
                {#if row.target !== undefined}
                  <span class="block font-mono text-muted wrap-anywhere">
                    {@render fromTo(
                      keyWithinRoot(row.target.from),
                      keyWithinRoot(row.target.to),
                    )}
                  </span>
                {/if}
              {/snippet}
              {#snippet details()}
                {@render rowDetails(row)}
              {/snippet}
            </AccordionItem>
          {/each}
        </ul>
      {/key}
    {/if}

    {#if !connection.isDelegation && !protocol?.leaf}
      <select
        class="select select-sm w-full"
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
{/snippet}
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

  {#if inspectHop}
    {#if sharedWithCopies}<p class="text-xs text-warning-ink">
        Editing this definition changes every instance.
      </p>{/if}
    {@render realization()}
  {/if}
  <div class="space-y-3 text-xs">
    <!-- Each end flat on the inspector, the two split by a hairline: the
         component, then its port's fields. -->
    <div class="divide-y divide-base-300 [&>*]:py-3 [&>*:first-child]:pt-0">
      {#each ends as e (e.end)}
        <div class="space-y-2" data-testid="connection-{e.end}">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-muted">{e.heading}:</span>
            <ComponentIcon icon={e.icon} defaultClass="text-muted" />
            <span
              class="font-mono font-semibold truncate"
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
        title="Swap From and To"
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
        Roles: <span class={[protocol.roles.length > 0 && "font-mono"]}>
          {roleSummary}
        </span>
      </div>
      <div class="text-xs text-muted">
        Can carry:
        <span class={[protocol.encapsulates.length > 0 && "font-mono"]}>
          {protocol.encapsulates.length === 0
            ? "nothing"
            : [...new Set(protocol.encapsulates)].join(", ")}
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

    {#if !inspectHop}{@render realization()}{/if}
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
