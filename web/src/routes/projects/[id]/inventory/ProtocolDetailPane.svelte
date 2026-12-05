<script lang="ts">
  import Icon from "../../../../components/Icon.svelte";
  import DeleteConfirmPanel from "../../../../components/DeleteConfirmPanel.svelte";
  import TabBar from "../../../../components/TabBar.svelte";
  import { builtin } from "../../../../iconHelper";

  const closeIcon = builtin("x");
  // Detail pane for the selected protocol. Fills the right `Pane` of the
  // Inventory workspace, like DetailPane does for components. Overview edits
  // the protocol in the system model and reports a refusal back, so the caller
  // can show it. Messages and Usage are read-only. Delete mirrors DetailPane's
  // type-to-confirm gate, with the usages as blockers.
  import type { ProtocolPatch } from "../../../../actionLog";
  import type {
    ProtocolData,
    ProtocolMessageData,
    ProtocolUsage,
  } from "../../../../modelView";
  import { inventoryEntityHref, inventoryProtocolHref } from "./protocolLink";
  import TagInput from "../../../../components/TagInput.svelte";
  import { nameProblem } from "../../../../modelNames";

  let {
    projectId,
    protocol,
    allProtocols,
    messages,
    usage,
    onupdate,
    ondelete,
    onrename = undefined,
    readonly = false,
  }: {
    projectId: string | null;
    protocol: ProtocolData;
    /** Every protocol in the model, for the `encapsulates` checkboxes. */
    allProtocols: readonly ProtocolData[];
    messages: readonly ProtocolMessageData[];
    usage: ProtocolUsage;
    /**
     * Apply a protocol edit. Resolves to `true` when the model accepted it, and
     * `false` when it refused it (the refusal is shown by the caller).
     */
    onupdate: (patch: ProtocolPatch) => Promise<boolean>;
    ondelete: () => Promise<void>;
    /**
     * Rename the protocol in the system model (every port and `encapsulates`
     * entry naming it follows). Omitted leaves the header read-only, like
     * DetailPane's.
     */
    onrename?: ((newLabel: string) => Promise<void>) | undefined;
    /** Freezes the name field (lock holder). */
    readonly?: boolean;
  } = $props();

  // Why the header field's value cannot be the protocol's name, shown under
  // the field. The value stays so the user can fix it (Escape puts the
  // current name back). Mirrors DetailPane's header.
  let nameError = $state<string | null>(null);

  function commitName(input: HTMLInputElement): void {
    const current = protocol.label;
    const name = input.value.trim();
    if (name === current) {
      input.value = current;
      nameError = null;
      return;
    }
    const taken = allProtocols
      .map((p) => p.label)
      .filter((label) => label !== current);
    const problem = nameProblem("protocol", name, taken);
    if (problem !== undefined) {
      nameError = problem;
      return;
    }
    nameError = null;
    // Show the model's name until it reloads: a refused rename (reported as
    // a toast) then leaves the field matching the model.
    input.value = current;
    void onrename?.(name);
  }

  function cancelName(input: HTMLInputElement): void {
    input.value = protocol.label;
    nameError = null;
  }

  type Tab = "Overview" | "Messages" | "Usage" | "Delete";
  const TABS: readonly Tab[] = ["Overview", "Messages", "Usage", "Delete"];

  let activeTab = $state<Tab>("Overview");

  // Reset the per-protocol delete confirmation when the open protocol changes,
  // so a half-typed label does not carry over. The tab itself is kept, like
  // DetailPane does for components. The encapsulates search is reset too, so a
  // query typed for one protocol does not filter the next one's options.
  let lastLabel = $state<string | null>(null);
  $effect(() => {
    if (protocol.label !== lastLabel) {
      lastLabel = protocol.label;
      nameError = null;
      carriesQuery = "";
      carriesListOpen = false;
      carriesActiveIndex = -1;
    }
  });

  // Blockers: every port that names the protocol and every protocol that lists
  // it in `encapsulates`. Both must be removed before the protocol can go.

  // Protocols this one already carries. Duplicates are collapsed for display;
  // the model stays authoritative and every edit replaces the whole list.
  let carriedLabels = $derived([...new Set(protocol.encapsulates)]);

  // Protocols that can be added: every protocol except this one and the ones it
  // already carries.
  let addableProtocols = $derived(
    allProtocols.filter(
      (p) =>
        p.label !== protocol.label && !protocol.encapsulates.includes(p.label),
    ),
  );

  let carriesQuery = $state("");
  let carriesListOpen = $state(false);
  let carriesActiveIndex = $state(-1);

  let carriesOptions = $derived(
    addableProtocols.filter((p) =>
      p.label.toLowerCase().includes(carriesQuery.trim().toLowerCase()),
    ),
  );

  function parseList(text: string): string[] {
    return text
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item !== "");
  }

  // Each commit sends one op. A refusal leaves the model untouched, so the
  // control is put back to the model's value instead of showing an edit that
  // was never written.
  async function commitFullName(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const applied = await onupdate({ full_name: input.value.trim() });
    if (!applied) input.value = protocol.full_name;
  }

  // Chips are drawn from the model, so a refused edit needs no rollback.
  function commitTags(tags: string[]): void {
    void onupdate({ tags });
  }

  // Tags on any protocol in the model, offered as completions.
  let knownProtocolTags = $derived(
    [...new Set(allProtocols.flatMap((p) => p.tags))].sort(),
  );

  async function commitRoles(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const applied = await onupdate({ roles: parseList(input.value) });
    if (!applied) input.value = protocol.roles.join(", ");
  }

  async function commitLeaf(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const applied = await onupdate({ leaf: input.checked });
    if (!applied) input.checked = protocol.leaf;
  }

  // Add or remove one protocol from `encapsulates`. The update replaces the
  // whole list; a refusal leaves the model — and so the list — untouched and is
  // shown by the caller.
  async function addCarried(label: string): Promise<void> {
    const next = [
      ...protocol.encapsulates.filter((existing) => existing !== label),
      label,
    ];
    await onupdate({ encapsulates: next });
    carriesQuery = "";
    carriesListOpen = false;
    carriesActiveIndex = -1;
  }

  async function removeCarried(label: string): Promise<void> {
    const next = protocol.encapsulates.filter((existing) => existing !== label);
    await onupdate({ encapsulates: next });
  }

  function onCarriesKeydown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (carriesOptions.length === 0) return;
      carriesListOpen = true;
      const step = event.key === "ArrowDown" ? 1 : carriesOptions.length - 1;
      carriesActiveIndex = (carriesActiveIndex + step) % carriesOptions.length;
      return;
    }
    if (event.key === "Enter" && carriesListOpen && carriesActiveIndex >= 0) {
      const option = carriesOptions[carriesActiveIndex];
      if (option !== undefined) {
        event.preventDefault();
        void addCarried(option.label);
      }
      return;
    }
    if (event.key === "Escape" && carriesListOpen) {
      event.preventDefault();
      event.stopPropagation();
      carriesListOpen = false;
      carriesActiveIndex = -1;
    }
  }

  function connectionLabel(ref: { scopePath: string; label: string }): string {
    return ref.scopePath === "" ? ref.label : `${ref.scopePath} › ${ref.label}`;
  }
</script>

<div
  class="bg-base-100 flex flex-col flex-1 min-h-[180px] md:min-h-0 w-full min-w-0"
  data-testid="protocol-detail-pane"
>
  <!--
    The label as an editable field, like DetailPane's header: Enter or blur
    commits, Escape reverts, the problem shows under the field.
  -->
  <div class="px-4 pt-3">
    <h2 class="flex items-center gap-2 font-mono font-semibold text-base">
      {#key protocol.label}
        <input
          type="text"
          value={protocol.label}
          onchange={(e) => commitName(e.currentTarget)}
          onkeydown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
            if (e.key === "Escape") cancelName(e.currentTarget);
          }}
          disabled={readonly || onrename === undefined}
          class="input input-sm font-mono font-semibold text-base min-w-0 flex-1"
          class:input-error={nameError !== null}
          aria-label="Protocol name"
          title="Rename the protocol (Enter to save, Escape to cancel)"
          aria-invalid={nameError !== null}
          data-testid="protocol-name-input"
        />
      {/key}
    </h2>
    {#if nameError !== null}
      <p
        class="text-xs text-error-ink mt-1"
        role="alert"
        data-testid="protocol-name-error"
      >
        {nameError}
      </p>
    {/if}
    {#if protocol.full_name}
      <p class="text-xs text-base-content/60">{protocol.full_name}</p>
    {/if}
  </div>

  <TabBar
    tabs={TABS}
    bind:active={activeTab}
    label="Protocol details"
    class="mt-2"
  />

  <div class="flex-1 min-h-0 overflow-auto p-4 text-sm flex flex-col gap-4">
    {#if activeTab === "Overview"}
      <div class="flex flex-col gap-3" data-testid="protocol-overview">
        <label class="form-control">
          <span
            class="label-text text-xs font-semibold text-base-content/70 py-1"
          >
            Full name
          </span>
          <input
            type="text"
            class="input input-sm w-full"
            value={protocol.full_name}
            onchange={(e) => void commitFullName(e)}
          />
        </label>

        <div class="form-control">
          <label
            class="label-text text-xs font-semibold text-base-content/70 py-1"
            for="protocol-tags-input"
          >
            Tags
          </label>
          <TagInput
            id="protocol-tags-input"
            tags={protocol.tags}
            knownTags={knownProtocolTags}
            onchange={commitTags}
          />
        </div>

        <label class="form-control">
          <span
            class="label-text text-xs font-semibold text-base-content/70 py-1"
          >
            Roles <span class="font-normal">(empty allows any role)</span>
          </span>
          <input
            type="text"
            class="input input-sm w-full"
            value={protocol.roles.join(", ")}
            onchange={(e) => void commitRoles(e)}
          />
        </label>

        <label class="label cursor-pointer justify-start gap-2 py-0">
          <input
            type="checkbox"
            class="checkbox checkbox-sm"
            checked={protocol.leaf}
            onchange={(e) => void commitLeaf(e)}
          />
          <span class="label-text text-sm">
            Leaf: concrete enough to need no further realization
          </span>
        </label>

        <fieldset
          class="flex flex-col gap-2"
          data-testid="protocol-encapsulates"
        >
          <legend class="text-xs font-semibold text-base-content/70 py-1">
            Can carry (encapsulates)
          </legend>
          <p class="text-xs text-base-content/50">
            Protocols this one can carry as payload.
          </p>

          {#if carriedLabels.length === 0}
            <p
              class="text-base-content/50 italic"
              data-testid="protocol-encapsulates-empty"
            >
              Carries no other protocols
            </p>
          {:else}
            <ul
              class="flex flex-col gap-1"
              data-testid="protocol-encapsulates-list"
            >
              {#each carriedLabels as label (label)}
                <li
                  class="flex items-center justify-between gap-2 border border-base-300 bg-base-200 px-2 py-1"
                >
                  <span class="font-mono text-sm">{label}</span>
                  <button
                    type="button"
                    class="btn btn-xs btn-ghost btn-square text-error-ink"
                    aria-label="Remove {label}"
                    title="Remove {label}"
                    onclick={() => void removeCarried(label)}
                  >
                    <Icon icon={closeIcon} class="h-3.5 w-3.5" />
                  </button>
                </li>
              {/each}
            </ul>
          {/if}

          <div class="form-control relative">
            <label class="label py-1" for="protocol-encapsulates-search">
              <span
                class="label-text text-xs font-semibold text-base-content/70"
              >
                Add a protocol
              </span>
            </label>
            <input
              id="protocol-encapsulates-search"
              type="text"
              role="combobox"
              aria-expanded={carriesListOpen}
              aria-controls="protocol-encapsulates-options"
              aria-autocomplete="list"
              aria-activedescendant={carriesActiveIndex >= 0
                ? `protocol-encapsulates-option-${String(carriesActiveIndex)}`
                : undefined}
              bind:value={carriesQuery}
              placeholder={addableProtocols.length === 0
                ? "No protocols left to add"
                : "Type to search protocols"}
              class="input input-sm w-full"
              data-testid="protocol-encapsulates-search"
              autocomplete="off"
              disabled={addableProtocols.length === 0}
              oninput={() => {
                carriesListOpen = true;
                carriesActiveIndex = -1;
              }}
              onfocus={() => (carriesListOpen = true)}
              onblur={() => {
                carriesListOpen = false;
                carriesActiveIndex = -1;
              }}
              onkeydown={onCarriesKeydown}
            />
            {#if carriesListOpen && carriesOptions.length > 0}
              <ul
                id="protocol-encapsulates-options"
                role="listbox"
                class="menu menu-sm w-full bg-base-100 border border-base-300 shadow-(--shadow-overlay) absolute top-full left-0 right-0 z-10 mt-1 max-h-48 overflow-y-auto flex-nowrap"
                data-testid="protocol-encapsulates-options"
              >
                {#each carriesOptions as option, index (option.label)}
                  <li
                    id="protocol-encapsulates-option-{index}"
                    role="option"
                    aria-selected={index === carriesActiveIndex}
                  >
                    <!-- mousedown, not click: the input must not blur first. -->
                    <button
                      type="button"
                      tabindex="-1"
                      class:menu-active={index === carriesActiveIndex}
                      data-testid="protocol-encapsulates-option"
                      onmousedown={(e) => {
                        e.preventDefault();
                        void addCarried(option.label);
                      }}
                    >
                      <span class="font-medium font-mono">{option.label}</span>
                      {#if option.full_name}
                        <span class="text-xs text-base-content/60">
                          {option.full_name}
                        </span>
                      {/if}
                    </button>
                  </li>
                {/each}
              </ul>
            {:else if carriesListOpen && carriesQuery.trim() !== "" && addableProtocols.length > 0}
              <p
                class="text-xs text-base-content/50 mt-1"
                data-testid="protocol-encapsulates-no-match"
              >
                No matching protocol.
              </p>
            {/if}
          </div>
        </fieldset>
      </div>
    {:else if activeTab === "Messages"}
      <div data-testid="protocol-messages">
        {#if messages.length === 0}
          <p class="text-base-content/50 italic">
            This protocol declares no messages.
          </p>
        {:else}
          {#each messages as message (message.label)}
            <div class="mb-3">
              <p class="font-semibold font-mono">{message.label}</p>
              {#if message.fields.length === 0}
                <p class="text-xs text-base-content/50 italic">No fields.</p>
              {:else}
                <table class="table table-xs">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Type</th>
                      <th>Required</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each message.fields as field (field.label)}
                      <tr>
                        <td class="font-mono">{field.label}</td>
                        <td class="font-mono">{field.type || "—"}</td>
                        <td>{field.required ? "yes" : "no"}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              {/if}
            </div>
          {/each}
        {/if}
      </div>
    {:else if activeTab === "Usage"}
      <div class="flex flex-col gap-4" data-testid="protocol-usage">
        <section>
          <h3
            class="text-xs font-semibold uppercase tracking-wider text-base-content/70 mb-1"
          >
            Ports using it
          </h3>
          {#if usage.ports.length === 0}
            <p class="text-base-content/50 italic">
              No port uses this protocol.
            </p>
          {:else}
            <ul class="flex flex-col gap-1">
              {#each usage.ports as port (`${port.componentKey}/${port.portLabel}`)}
                <li>
                  <a
                    class="link link-hover font-mono"
                    href={inventoryEntityHref(projectId, port.componentLabel)}
                  >
                    {port.componentLabel} · {port.portLabel}
                  </a>
                </li>
              {/each}
            </ul>
          {/if}
        </section>

        <section>
          <h3
            class="text-xs font-semibold uppercase tracking-wider text-base-content/70 mb-1"
          >
            Protocols that can carry it
          </h3>
          {#if usage.listedBy.length === 0}
            <p class="text-base-content/50 italic">
              No protocol lists it in encapsulates.
            </p>
          {:else}
            <ul class="flex flex-col gap-1">
              {#each usage.listedBy as label (label)}
                <li>
                  <a
                    class="link link-hover font-mono"
                    href={inventoryProtocolHref(projectId, label)}
                  >
                    {label}
                  </a>
                </li>
              {/each}
            </ul>
          {/if}
        </section>

        <section>
          <h3
            class="text-xs font-semibold uppercase tracking-wider text-base-content/70 mb-1"
          >
            Connections it types
          </h3>
          {#if usage.connections.length === 0}
            <p class="text-base-content/50 italic">
              No connection is typed by it.
            </p>
          {:else}
            <ul class="flex flex-col gap-1 font-mono">
              {#each usage.connections as ref (`${ref.scopePath}/${ref.label}`)}
                <li>{connectionLabel(ref)}</li>
              {/each}
            </ul>
          {/if}
        </section>
      </div>
    {:else if activeTab === "Delete"}
      <DeleteConfirmPanel
        label={protocol.label}
        blockers={[
          ...usage.ports.map((port) => ({
            key: `${port.componentKey}/${port.portLabel}`,
            text: `${port.componentLabel} · ${port.portLabel}`,
            href: inventoryEntityHref(projectId, port.componentLabel),
          })),
          ...usage.listedBy.map((label) => ({
            key: `listed:${label}`,
            text: `${label} lists it in encapsulates`,
            href: inventoryProtocolHref(projectId, label),
          })),
        ]}
        blockersTitle="Still used — remove these first"
        {ondelete}
        testid="protocol-delete-tab"
        confirmTestid="protocol-delete-confirm"
        inputId="protocol-delete-confirm-input"
      />
    {/if}
  </div>
</div>
