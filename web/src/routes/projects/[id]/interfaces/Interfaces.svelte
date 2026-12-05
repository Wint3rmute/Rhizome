<script lang="ts">
  // The Interfaces page: a component's outward-facing interfaces as a table,
  // the shape of an interface control document. The scope bar picks the
  // component and narrows the rows; scope, filters and grouping live in the
  // address so a view of the table can be linked.
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { page } from "$app/state";
  import EmptyState from "../../../../components/EmptyState.svelte";
  import Icon from "../../../../components/Icon.svelte";
  import {
    ICON_STROKE_FINE,
    builtin,
    resolveModelIcon,
  } from "../../../../iconHelper";
  import { colorToSvgStroke } from "../modeling/visuals";
  import { getProjectModel } from "../../../../ProjectModel.svelte";
  import InterfaceTable from "./InterfaceTable.svelte";
  import ScopeBar from "./ScopeBar.svelte";
  import {
    applyFilters,
    defaultScope,
    groupRows,
    interfaceRows,
    readState,
    scopeOptions,
    writeState,
    type Filter,
    type GroupBy,
    type InterfacesState,
  } from "./interfaces";
  import { interfacesInput } from "./interfacesModel";

  let { projectId }: { projectId: string } = $props();

  const projectModel = getProjectModel();

  let input = $derived(interfacesInput(projectModel.model));
  let state = $derived(readState(page.url.searchParams));
  let options = $derived(scopeOptions(input.components));

  // A scope that is absent from the address, or no longer in the model (a
  // rename, a deleted component), falls back to the default one.
  let scopeKey = $derived(
    state.scope !== null && input.components.some((c) => c.key === state.scope)
      ? state.scope
      : defaultScope(input.components),
  );
  let scope = $derived(input.components.find((c) => c.key === scopeKey));

  let scopeStroke = $derived(colorToSvgStroke(scope?.color));

  let allRows = $derived(
    scope === undefined
      ? []
      : interfaceRows(scope, input.components, input.connections),
  );
  let rows = $derived(applyFilters(allRows, state.filters));
  let groups = $derived(groupRows(rows, state.group));
  let warningCount = $derived(rows.filter((r) => r.warnings.length > 0).length);

  function update(patch: Partial<InterfacesState>): void {
    const next: InterfacesState = {
      scope: scopeKey,
      filters: state.filters,
      group: state.group,
      ...patch,
    };
    const base = resolve("/projects/[id]/interfaces", { id: projectId });
    const query = writeState(next).toString();
    void goto(`${base}${query === "" ? "" : `?${query}`}` as ResolvedPathname, {
      replace: true,
      reset: false,
    });
  }

  let codeHref = $derived(resolve("/projects/[id]/code", { id: projectId }));

  const setScope = (key: string) => {
    update({ scope: key });
  };
  const setFilters = (filters: Filter[]) => {
    update({ filters });
  };
  const setGroup = (group: GroupBy) => {
    update({ group });
  };
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="interfaces-page">
  {#if !projectModel.ready}
    <div class="p-6 text-muted">Loading the model…</div>
  {:else if input.components.length === 0}
    <div class="grid flex-1 place-items-center">
      <EmptyState
        icon={builtin("cable")}
        title="No components yet"
        description="Interfaces belong to components. Add one in Modeling or in the code, and its outward-facing ports are listed here."
        testid="interfaces-empty-model"
      />
    </div>
  {:else}
    <ScopeBar
      {options}
      scope={scopeKey}
      filters={state.filters}
      rows={allRows}
      group={state.group}
      onscope={setScope}
      onfilters={setFilters}
      ongroup={setGroup}
    />

    {#if scope !== undefined}
      <header
        class="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-line px-4 py-3"
      >
        <Icon
          icon={resolveModelIcon(scope.icon)?.icon ?? builtin("box")}
          class="h-5 w-5 shrink-0 self-center {scopeStroke
            ? ''
            : 'text-base-content'}"
          style={scopeStroke ? `color: ${scopeStroke}` : undefined}
          strokeWidth={ICON_STROKE_FINE}
          data-testid="interfaces-scope-icon"
        />
        <h1 class="font-mono text-[15px] font-semibold normal-case">
          {scope.key}
        </h1>
        {#if scope.fullName !== ""}
          <span class="text-muted">{scope.fullName}</span>
        {/if}
        <span
          class="ml-auto font-mono text-[12px] text-muted"
          data-testid="interface-count"
        >
          {rows.length === allRows.length
            ? `${String(rows.length)} ${rows.length === 1 ? "interface" : "interfaces"}`
            : `${String(rows.length)} of ${String(allRows.length)} interfaces`}
          {#if warningCount > 0}
            · {warningCount} with warnings
          {/if}
        </span>
      </header>
    {/if}

    <div class="min-h-0 flex-1 overflow-auto">
      {#if scope === undefined}
        <!-- unreachable: a scope always exists once there are components -->
      {:else if allRows.length === 0}
        <div class="grid h-full place-items-center">
          <EmptyState
            icon={builtin("cable")}
            title="No outward-facing interfaces"
            description={`None of the ports of ${scope.label} are marked external. Set external = true on a port to list it here.`}
            testid="interfaces-empty-scope"
          />
        </div>
      {:else if rows.length === 0}
        <div class="grid h-full place-items-center">
          <EmptyState
            icon={builtin("search")}
            title="No interface matches"
            description="Remove a filter from the bar to see the rest."
            testid="interfaces-empty-filter"
          />
        </div>
      {:else}
        <InterfaceTable
          {codeHref}
          {groups}
          scope={scope.key}
          protocols={input.protocols}
        />
      {/if}
    </div>
  {/if}
</div>
