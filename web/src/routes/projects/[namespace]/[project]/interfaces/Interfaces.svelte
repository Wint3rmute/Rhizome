<script lang="ts">
  // The Interfaces page: the outward-facing interfaces of one or more
  // components, a chapter each, in the shape of an interface control
  // document. The scope bar picks the components and narrows every chapter;
  // scope, filters and grouping live in the address so a view can be linked.
  import { projectParams } from "../../../../../vfs/projectId";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { page } from "$app/state";
  import EmptyState from "../../../../../components/EmptyState.svelte";
  import { builtin } from "../../../../../iconHelper";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import { safeGetItem, safeSetItem } from "../../../../../safeStorage";
  import InterfaceSection from "./InterfaceSection.svelte";
  import ScopeBar from "./ScopeBar.svelte";
  import {
    applyFilters,
    FILTERS_STORAGE_KEY,
    defaultScope,
    groupRows,
    interfaceRows,
    isUnspecified,
    parseStoredFilters,
    readState,
    scopeOptions,
    serializeFilters,
    writeState,
    type Filter,
    type GroupBy,
    type IfaceComponent,
    type InterfaceRow,
    type InterfacesState,
    type RowGroup,
  } from "./interfaces";
  import { interfacesInput } from "./interfacesModel";

  let { projectId }: { projectId: string } = $props();

  const projectModel = getProjectModel();

  let input = $derived(interfacesInput(projectModel.model));
  // The filter expression outlives the address: filters in the address (a
  // linked view) win and are remembered, otherwise the remembered ones apply,
  // so they survive switching pages and reloads.
  let remembered = $state<Filter[]>(
    parseStoredFilters(safeGetItem(FILTERS_STORAGE_KEY)),
  );
  let urlState = $derived(readState(page.url.searchParams));
  let view: InterfacesState = $derived({
    ...urlState,
    filters: urlState.filters.length > 0 ? urlState.filters : remembered,
  });

  function remember(filters: Filter[]): void {
    remembered = filters;
    safeSetItem(FILTERS_STORAGE_KEY, serializeFilters(filters));
  }

  $effect(() => {
    if (urlState.filters.length > 0) remember(urlState.filters);
  });
  let options = $derived(scopeOptions(input.components));

  // Components named by the address that are still in the model, in the order
  // given. With none given (or every one renamed or deleted) the page opens
  // on the default component; an address that clears the scope stays empty.
  let scopeKeys = $derived.by((): string[] => {
    const known = new Set(input.components.map((c) => c.key));
    // Removed on purpose: stay empty rather than reopening the default.
    if (view.scopes !== null && view.scopes.length === 0) return [];
    const named = (view.scopes ?? []).filter((key) => known.has(key));
    if (named.length > 0) return named;
    const fallback = defaultScope(input.components);
    return fallback === null ? [] : [fallback];
  });

  interface Chapter {
    component: IfaceComponent;
    allRows: InterfaceRow[];
    groups: RowGroup[];
    anchor: string;
  }

  let chapters = $derived(
    scopeKeys.flatMap((key, index): Chapter[] => {
      const component = input.components.find((c) => c.key === key);
      if (component === undefined) return [];
      const allRows = interfaceRows(
        component,
        input.connections,
        projectModel.diagnostics,
      );
      const rows = applyFilters(allRows, view.filters);
      return [
        {
          component,
          allRows,
          groups: groupRows(rows, view.group),
          anchor: `chapter-${String(index)}`,
        },
      ];
    }),
  );
  let anchors = $derived(
    new Map(chapters.map((c) => [c.component.key, c.anchor])),
  );
  // What the bar completes from: the interfaces of every chapter.
  let barRows = $derived(chapters.flatMap((c) => c.allRows));

  let shownCount = $derived(
    chapters.reduce(
      (n, c) => n + c.groups.reduce((m, g) => m + g.rows.length, 0),
      0,
    ),
  );
  let totalCount = $derived(chapters.reduce((n, c) => n + c.allRows.length, 0));
  let warningCount = $derived(
    chapters.reduce(
      (n, c) =>
        n +
        c.groups.reduce(
          (m, g) => m + g.rows.filter((r) => r.warnings.length > 0).length,
          0,
        ),
      0,
    ),
  );

  let unspecifiedCount = $derived(
    chapters.reduce((n, c) => n + c.allRows.filter(isUnspecified).length, 0),
  );

  function update(patch: Partial<InterfacesState>): void {
    const next: InterfacesState = {
      scopes: scopeKeys,
      filters: view.filters,
      group: view.group,
      ...patch,
    };
    const base = resolve(
      "/projects/[namespace]/[project]/interfaces",
      projectParams(projectId),
    );
    const query = writeState(next).toString();
    void goto(`${base}${query === "" ? "" : `?${query}`}` as ResolvedPathname, {
      replace: true,
      reset: false,
    });
  }

  let codeHref = $derived(
    resolve("/projects/[namespace]/[project]/code", projectParams(projectId)),
  );

  const setScopes = (scopes: string[]) => {
    update({ scopes });
  };
  const setFilters = (filters: Filter[]) => {
    remember(filters);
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
      scopes={scopeKeys}
      filters={view.filters}
      rows={barRows}
      group={view.group}
      onscopes={setScopes}
      onfilters={setFilters}
      ongroup={setGroup}
    />

    <div class="min-h-0 flex-1 overflow-auto">
      {#if chapters.length > 1}
        <p
          class="px-4 py-2 text-[12px] tabular-nums text-muted"
          data-testid="interface-count"
        >
          {chapters.length} components ·
          {shownCount === totalCount
            ? `${String(totalCount)} interfaces`
            : `${String(shownCount)} of ${String(totalCount)} interfaces`}
          {#if warningCount > 0}
            · {warningCount} with warnings
          {/if}
          {#if unspecifiedCount > 0}
            · {unspecifiedCount} unspecified
          {/if}
        </p>
      {/if}
      {#if chapters.length === 0}
        <div class="grid place-items-center py-16">
          <EmptyState
            icon={builtin("cable")}
            title="No component selected"
            description="Choose a component in the bar above to list its outward-facing interfaces."
            testid="interfaces-no-scope"
          />
        </div>
      {/if}
      {#each chapters as chapter (chapter.component.key)}
        <InterfaceSection
          component={chapter.component}
          allRows={chapter.allRows}
          groups={chapter.groups}
          protocols={input.protocols}
          {codeHref}
          {anchors}
          anchor={chapter.anchor}
        />
      {/each}
    </div>
  {/if}
</div>
