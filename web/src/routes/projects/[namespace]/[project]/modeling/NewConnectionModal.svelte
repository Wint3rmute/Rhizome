<script lang="ts">
  import CheckboxField from "../../../../../components/CheckboxField.svelte";
  import Combobox from "../../../../../components/Combobox.svelte";
  import FieldError from "../../../../../components/FieldError.svelte";
  import FieldLabel from "../../../../../components/FieldLabel.svelte";
  import Modal from "../../../../../components/Modal.svelte";

  // "New connection" dialog. Opens when an arrow is dragged between two
  // components and creates the connection together with one new port on each
  // end, as a single undoable step. Nothing but the protocol needs a decision:
  // every other field is prefilled, and Enter creates with the defaults.
  //
  // The decision logic (defaults, validation, the op sent) lives in
  // `newConnection.ts`; this file is the form around it.
  import { untrack } from "svelte";
  import { draft_scene } from "rhizome";
  import DiagramSceneView from "./DiagramSceneView.svelte";
  import { buildReadOnlyScene } from "./scene";
  import type { ModelMutationOp } from "../../../../../history/applyMutation";
  import type { ProtocolData } from "../../../../../modelView";
  import {
    type ConnectionDraft,
    type NewConnectionRequest,
    buildConnectOp,
    delegationOuterSide,
    initialDraft,
    needsOuterConversion,
    orderProtocols,
    outerConversionSetsExternal,
    outerConversionSource,
    presetDelegationRoles,
    presetRoles,
    rememberProtocol,
    validateDraft,
  } from "./newConnection";

  interface Props {
    /** What is being connected; `null` keeps the dialog closed. */
    request: NewConnectionRequest | null;
    protocols: readonly ProtocolData[];
    /** How many ports name each protocol, to float the used ones up. */
    protocolUsage: ReadonlyMap<string, number>;
    /** Every connection label in the model (views key connections by name). */
    takenConnectionLabels: readonly string[];
    oncreate: (op: ModelMutationOp) => void;
    onclose: () => void;
  }

  let {
    request,
    protocols,
    protocolUsage,
    takenConnectionLabels,
    oncreate,
    onclose,
  }: Props = $props();

  let draft = $state<ConnectionDraft | null>(null);
  let nameInput = $state<HTMLInputElement | undefined>(undefined);

  // Roles are reset whenever the protocol changes between "none", "a protocol
  // that will be created" and "an existing protocol" (or to another existing
  // one) — the role options belong to the protocol. Retyping within one state
  // keeps whatever the user picked.
  let presetKey = "";

  $effect(() => {
    if (request === null) {
      draft = null;
      return;
    }
    // Build locally, then assign once: reading `draft` here would subscribe
    // this effect to every fresh object it writes (an infinite loop).
    // Everything the draft derives from the request stays inside `untrack`
    // — including the inner-end read below — so opening the dialog never
    // subscribes this effect to the request it just built from.
    const { fresh, innerProtocol, conversionProtocol, conversionRole } =
      untrack(() => {
        const computed = initialDraft(request, {
          takenConnectionLabels,
          protocols,
        });
        // Delegation with an existing inner port: the picker is locked to the
        // inner port's protocol (it types nothing new), so seed the display.
        const outerSide = delegationOuterSide(request);
        const inner =
          outerSide === "from"
            ? request.to
            : outerSide === "to"
              ? request.from
              : undefined;
        const protocol =
          inner?.existingPort !== undefined
            ? inner.existingPortProtocol
            : undefined;
        // Conversion (existing typed outer → new inner): prefill the inner
        // with the outer's old type so wan-https-style edges stay valid.
        const converts = needsOuterConversion(request);
        const source = converts ? outerConversionSource(request) : null;
        const innerIsNew =
          inner !== undefined && inner.existingPort === undefined;
        return {
          fresh: computed,
          innerProtocol: protocol,
          conversionProtocol:
            converts && innerIsNew ? (source?.protocol ?? "") : "",
          conversionRole: converts && innerIsNew ? (source?.role ?? "") : "",
        };
      });
    if (innerProtocol !== undefined) {
      fresh.protocol = innerProtocol;
    } else if (conversionProtocol !== "") {
      fresh.protocol = conversionProtocol;
      const resolved = protocols.find((p) => p.label === conversionProtocol);
      const roles = presetDelegationRoles(resolved);
      // Prefer the outer's old role when it names one; else the protocol default.
      const role = conversionRole !== "" ? conversionRole : roles.inner;
      if (delegationOuterSide(request) === "from") {
        fresh.to.role = role;
      } else {
        fresh.from.role = role;
      }
    }
    draft = fresh;
    presetKey = "";
  });

  // Focus the name once the dialog is on screen. A plain `autofocus` is not
  // enough: the dialog opens from the end of a mouse drag, and the `click`
  // that follows the mouse-up hands focus back to the canvas. Waiting for the
  // next frame lets that settle, so Enter works right away. Focus the user
  // already moved into the dialog is left alone.
  $effect(() => {
    const input = nameInput;
    // `bind:this` yields `null` once the dialog unmounts (the declared type
    // only names `undefined` for the pre-mount state) — guard both, or the
    // close path throws `Cannot read properties of null (reading 'closest')`.
    if (input == null) return;
    const frame = requestAnimationFrame(() => {
      // The dialog may have closed before the frame ran (its `bind:this`
      // is then already `null`, and the input is detached): never steal
      // focus in that case.
      const dialog = input.closest('[role="dialog"]');
      if (dialog === null) return;
      if (dialog.contains(document.activeElement)) return;
      input.focus();
    });
    return () => cancelAnimationFrame(frame);
  });

  let validation = $derived(
    request !== null && draft !== null
      ? validateDraft(request, draft, { takenConnectionLabels, protocols })
      : null,
  );

  let protocolText = $derived(draft?.protocol.trim() ?? "");
  let activeProtocol = $derived(
    protocols.find((p) => p.label === protocolText),
  );
  let isNewProtocol = $derived(
    protocolText !== "" &&
      activeProtocol === undefined &&
      !protocolText.includes("/"),
  );

  type ProtocolOption =
    | { kind: "existing"; protocol: ProtocolData }
    | { kind: "create"; label: string };

  let options = $derived.by<ProtocolOption[]>(() => {
    const query = protocolText.toLowerCase();
    const ordered = orderProtocols(protocols, protocolUsage);
    const matching =
      query === ""
        ? ordered
        : ordered.filter((p) => p.label.toLowerCase().includes(query));
    const list: ProtocolOption[] = matching.map((protocol) => ({
      kind: "existing",
      protocol,
    }));
    if (isNewProtocol) list.push({ kind: "create", label: protocolText });
    return list;
  });

  let fromEnd = $derived(request?.from);
  let toEnd = $derived(request?.to);

  // Delegation variant: one end names the scope itself (empty component).
  // The outer port inherits its type, so only the inner end is typed here.
  let delegationSide = $derived(
    request === null ? null : delegationOuterSide(request),
  );
  let isDelegation = $derived(delegationSide !== null);
  let innerEnd = $derived(
    delegationSide === "from"
      ? toEnd
      : delegationSide === "to"
        ? fromEnd
        : undefined,
  );
  let outerEnd = $derived(
    delegationSide === "from"
      ? fromEnd
      : delegationSide === "to"
        ? toEnd
        : undefined,
  );
  let protocolLocked = $derived(
    isDelegation && innerEnd?.existingPort !== undefined,
  );
  // Conversion: the outer already declares a type that moves inward.
  let convertsOuter = $derived(
    request !== null && needsOuterConversion(request),
  );
  let conversionSource = $derived(
    request === null ? null : outerConversionSource(request),
  );
  // Conversion also flips a private outer to a boundary dot.
  let conversionExternalPort = $derived(
    request === null ? null : outerConversionSetsExternal(request),
  );

  function setProtocol(text: string) {
    if (draft === null) return;
    draft.protocol = text;
    const trimmed = text.trim();
    const resolved = protocols.find((p) => p.label === trimmed);
    const key =
      trimmed === ""
        ? ""
        : resolved === undefined
          ? "new"
          : `existing:${resolved.label}`;
    if (key === presetKey) return;
    presetKey = key;
    if (delegationSide !== null) {
      const roles = presetDelegationRoles(resolved);
      if (delegationSide === "from") {
        draft.to.role = roles.inner;
      } else {
        draft.from.role = roles.inner;
      }
      return;
    }
    const roles = presetRoles(resolved);
    draft.from.role = roles.from;
    draft.to.role = roles.to;
  }

  function pick(option: ProtocolOption) {
    setProtocol(
      option.kind === "existing" ? option.protocol.label : option.label,
    );
  }

  function submit() {
    if (request === null || draft === null || validation?.valid !== true) {
      return;
    }
    if (protocolText !== "") rememberProtocol(protocolText);
    oncreate(buildConnectOp(request, draft, protocols));
  }

  // Enter in any text field or select creates, unless the protocol list just
  // claimed it to pick an option.
  function onFormKeydown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.defaultPrevented) return;
    const target = event.target;
    const isTextField =
      target instanceof HTMLInputElement && target.type === "text";
    if (isTextField || target instanceof HTMLSelectElement) {
      event.preventDefault();
      submit();
    }
  }

  // ── Preview ────────────────────────────────────────────────────────────────

  // The two boxes and the line between them, drawn as the canvas will draw
  // the connection: the arrowheads follow the roles of the ports.
  let preview = $derived.by(() => {
    if (draft === null || fromEnd === undefined || toEnd === undefined)
      return null;
    const end = (
      info: typeof fromEnd,
      port: { name: string; role: string },
      outer: boolean,
    ) => ({
      component: info.label,
      port: info.existingPort ?? (port.name.trim() || "…"),
      role:
        (info.existingPort !== undefined ? info.existingPortRole : port.role) ||
        null,
      outer,
    });
    return buildReadOnlyScene(
      draft_scene({
        label: draft.label.trim() || "…",
        from: end(fromEnd, draft.from, delegationSide === "from"),
        to: end(toEnd, draft.to, delegationSide === "to"),
      }),
    );
  });
</script>

{#if request !== null && draft !== null && fromEnd !== undefined && toEnd !== undefined}
  <Modal
    open
    {onclose}
    title="New connection"
    testid="new-connection-modal"
    width="2xl"
    onkeydown={onFormKeydown}
    confirm={{
      label: "Create connection",
      onclick: submit,
      disabled: validation?.valid !== true,
      testid: "new-connection-create",
    }}
  >
    {#snippet heading()}<span class="text-muted">+</span> New connection{/snippet}

    <div class="overflow-y-auto flex-1 py-4 pr-1 flex flex-col gap-4">
      {#if preview !== null}
        <div
          class="h-28 shrink-0"
          role="img"
          aria-label="{fromEnd.label} connected to {toEnd.label}"
          data-testid="new-connection-preview"
        >
          <DiagramSceneView scene={preview} viewKey="draft" />
        </div>
      {/if}

      {#if isDelegation && outerEnd !== undefined && innerEnd !== undefined}
        {const outerPortName = $derived(
          outerEnd.existingPort ??
            (delegationSide === "from"
              ? (draft?.from.name.trim() ?? "")
              : (draft?.to.name.trim() ?? "")),
        )}
        {const innerPortName = $derived(
          innerEnd.existingPort ??
            (delegationSide === "from"
              ? (draft?.to.name.trim() ?? "")
              : (draft?.from.name.trim() ?? "")),
        )}
        <div
          class="alert alert-info py-2 text-xs"
          data-testid="new-connection-delegation"
        >
          <span>
            Delegates inward — <code class="inline-code">
              ./{outerPortName}
            </code>
            forwards to
            <code class="inline-code">{innerEnd.label}/{innerPortName}</code>.
            {#if convertsOuter && conversionSource && conversionSource.protocol !== ""}
              Moves <code class="inline-code">
                {conversionSource.protocol}
              </code>
              inward —
              <code class="inline-code">./{outerPortName}</code> becomes a proxy.
            {:else if convertsOuter}
              <code class="inline-code">./{outerPortName}</code> becomes a proxy.
            {:else}
              The outer port inherits its type; leave protocol and role blank.
            {/if}
          </span>
        </div>
        {#if conversionExternalPort}
          <div
            class="alert alert-warning py-2 text-xs"
            data-testid="new-connection-external-note"
          >
            <span>
              This will set <code class="inline-code">external = true</code>
              on port
              <code class="inline-code">{conversionExternalPort}</code> — only external
              ports can be delegated inwards.
            </span>
          </div>
        {/if}
      {/if}

      <div class="form-control">
        <FieldLabel for="new-conn-name" required>Connection name</FieldLabel>
        <input
          id="new-conn-name"
          type="text"
          bind:this={nameInput}
          bind:value={draft.label}
          class="input input-sm w-full font-medium"
          data-testid="new-connection-name"
          onfocus={(e) => e.currentTarget.select()}
        />
        {#if validation?.problems.label !== undefined}
          <FieldError data-testid="new-connection-problem">
            {validation.problems.label}
          </FieldError>
        {/if}
      </div>

      <div class="form-control relative">
        <FieldLabel for="new-conn-protocol">Protocol</FieldLabel>
        <Combobox
          id="new-conn-protocol"
          items={options}
          key={(option) =>
            option.kind === "existing"
              ? `p:${option.protocol.label}`
              : "create"}
          value={draft.protocol}
          placeholder={protocolLocked
            ? "Follows the inner port — no protocol to pick"
            : "No protocol (optional) — type to search or create"}
          data-testid="new-connection-protocol"
          listTestid="new-connection-protocol-list"
          optionTestid="new-connection-protocol-option"
          disabled={protocolLocked}
          title={protocolLocked
            ? "The inner port already exists: the protocol follows it."
            : undefined}
          oninput={(e) => setProtocol(e.currentTarget.value)}
          onpick={pick}
        >
          {#snippet option(option)}
            {#if option.kind === "existing"}
              <span class="font-medium">{option.protocol.label}</span>
              {#if option.protocol.roles.length > 0}
                <span class="text-xs text-muted">
                  {option.protocol.roles.join(" / ")}
                </span>
              {/if}
            {:else}
              <span>
                Create protocol
                <span class="font-medium">“{option.label}”</span>
              </span>
            {/if}
          {/snippet}
        </Combobox>
        {#if validation?.problems.protocol !== undefined}
          <FieldError>
            {validation.problems.protocol}
          </FieldError>
        {:else if isNewProtocol}
          <p
            class="text-xs text-muted mt-1"
            data-testid="new-connection-protocol-hint"
          >
            “{protocolText}” will be created as an empty protocol.
          </p>
        {/if}
      </div>

      <div class="grid grid-cols-2 gap-3">
        {#each [{ side: "from", end: fromEnd, port: draft.from, nameProblem: validation?.problems.fromName, roleProblem: validation?.problems.fromRole, isOuter: delegationSide === "from" }, { side: "to", end: toEnd, port: draft.to, nameProblem: validation?.problems.toName, roleProblem: validation?.problems.toRole, isOuter: delegationSide === "to" }] as column (column.side)}
          <fieldset
            class="flex flex-col gap-2"
            data-testid="new-connection-{column.side}-column"
          >
            <legend class="text-sm font-semibold">
              {column.end.label}
              <span class="font-normal text-muted">port</span>
            </legend>

            {#if column.end.existingPort !== undefined}
              <p class="text-sm" data-testid="new-connection-existing-port">
                Uses the existing port
                <span class="badge badge-sm badge-outline">
                  {column.end.existingPort}
                </span>
              </p>
              {#if column.isOuter}
                <p class="text-xs text-muted">
                  Inherits its type from the inner port — leave protocol and
                  role blank.
                </p>
              {/if}
            {:else}
              <div class="form-control">
                <label class="label py-1" for="new-conn-{column.side}-name">
                  <span class="label-text text-xs text-muted"> Name </span>
                </label>
                <input
                  id="new-conn-{column.side}-name"
                  type="text"
                  bind:value={column.port.name}
                  class="input input-sm w-full"
                  data-testid="new-connection-{column.side}-name"
                  onfocus={(e) => e.currentTarget.select()}
                />
                {#if column.nameProblem !== undefined}
                  <FieldError data-testid="new-connection-problem">
                    {column.nameProblem}
                  </FieldError>
                {/if}
              </div>

              {#if column.isOuter}
                <p class="text-xs text-muted">
                  Inherits its type from the inner port — no role to pick.
                </p>
              {:else}
                <div class="form-control">
                  <label class="label py-1" for="new-conn-{column.side}-role">
                    <span class="label-text text-xs text-muted"> Role </span>
                  </label>
                  {#if activeProtocol !== undefined && activeProtocol.roles.length > 0}
                    <select
                      id="new-conn-{column.side}-role"
                      bind:value={column.port.role}
                      class="select select-sm w-full"
                      data-testid="new-connection-{column.side}-role"
                    >
                      {#each activeProtocol.roles as role (role)}
                        <option value={role}>{role}</option>
                      {/each}
                    </select>
                  {:else if protocolText !== ""}
                    <select
                      id="new-conn-{column.side}-role"
                      class="select select-sm w-full"
                      data-testid="new-connection-{column.side}-role"
                      disabled
                    >
                      <option>No roles defined</option>
                    </select>
                  {:else}
                    <input
                      id="new-conn-{column.side}-role"
                      type="text"
                      bind:value={column.port.role}
                      placeholder="optional, e.g. provider"
                      class="input input-sm w-full"
                      data-testid="new-connection-{column.side}-role"
                    />
                  {/if}
                  {#if column.roleProblem !== undefined}
                    <FieldError>
                      {column.roleProblem}
                    </FieldError>
                  {/if}
                </div>
              {/if}

              <div class="flex flex-col">
                <CheckboxField
                  label="External port"
                  bind:checked={column.port.external}
                  disabled={column.isOuter}
                  title={column.isOuter
                    ? "The boundary port must stay external to delegate."
                    : undefined}
                  data-testid="new-connection-{column.side}-external"
                />
                <CheckboxField
                  label="Required"
                  bind:checked={column.port.required}
                  data-testid="new-connection-{column.side}-required"
                />
              </div>
            {/if}
          </fieldset>
        {/each}
      </div>
    </div>

    {#if validation?.problems.form !== undefined}
      <FieldError data-testid="new-connection-problem">
        {validation.problems.form}
      </FieldError>
    {/if}
  </Modal>
{/if}
