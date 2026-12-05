<script lang="ts">
  // One component's chapter of the page: a sticky header (icon in its model
  // colour, key, name, counts) over the component's interface table. A
  // chapter with nothing to list starts closed with a one-line note.
  import Icon from "../../../../components/Icon.svelte";
  import {
    ICON_STROKE_EMPHASIS,
    ICON_STROKE_FINE,
    builtin,
    resolveModelIcon,
  } from "../../../../iconHelper";
  import type { ResolvedPathname } from "$app/types";
  import { colorToSvgStroke } from "../modeling/visuals";
  import InterfaceTable from "./InterfaceTable.svelte";
  import {
    isUnspecified,
    type IfaceComponent,
    type IfaceProtocol,
    type InterfaceRow,
    type RowGroup,
  } from "./interfaces";

  interface Props {
    component: IfaceComponent;
    /** Every outward-facing interface of the component, before filtering. */
    allRows: readonly InterfaceRow[];
    /** The rows that pass the filters, grouped for display. */
    groups: readonly RowGroup[];
    protocols: ReadonlyMap<string, IfaceProtocol>;
    codeHref?: ResolvedPathname | null;
    /** DOM id of every chapter on the page, by component key: a peer that has
     * its own chapter links to it. */
    anchors: ReadonlyMap<string, string>;
    /** DOM id of this chapter. */
    anchor: string;
  }

  let {
    component,
    allRows,
    groups,
    protocols,
    codeHref = null,
    anchors,
    anchor,
  }: Props = $props();

  let shown = $derived(groups.reduce((n, g) => n + g.rows.length, 0));
  let warnings = $derived(
    groups.reduce(
      (n, g) => n + g.rows.filter((r) => r.warnings.length > 0).length,
      0,
    ),
  );
  let unspecified = $derived(allRows.filter(isUnspecified).length);
  let stroke = $derived(colorToSvgStroke(component.color));

  // Closed by the reader, or from the start when there is nothing to list.
  let closedByReader = $state<boolean | null>(null);
  let closed = $derived(closedByReader ?? allRows.length === 0);
</script>

<section id={anchor} data-testid="interface-section" data-scope={component.key}>
  <header class="section-header flex flex-wrap items-center gap-x-4 gap-y-1">
    <button
      type="button"
      class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 pr-4 text-left"
      aria-expanded={!closed}
      aria-controls="{anchor}-body"
      onclick={() => {
        closedByReader = !closed;
      }}
    >
      <!-- The chevron sits in the table's 36px expander gutter, so the icon
           and key line up with the interface names below. -->
      <span class="grid w-9 shrink-0 place-items-center">
        <Icon
          icon={builtin(closed ? "chevron-right" : "chevron-down")}
          class="h-4 w-4 text-muted"
          strokeWidth={ICON_STROKE_EMPHASIS}
        />
      </span>
      <Icon
        icon={resolveModelIcon(component.icon)?.icon ?? builtin("box")}
        class="h-5 w-5 shrink-0 {stroke ? '' : 'text-base-content'}"
        style={stroke ? `color: ${stroke}` : undefined}
        strokeWidth={ICON_STROKE_FINE}
        data-testid="interfaces-scope-icon"
      />
      <h2 class="font-mono text-[15px] font-semibold normal-case">
        {component.key}
      </h2>
      {#if component.fullName !== ""}
        <span class="truncate text-muted">{component.fullName}</span>
      {/if}
    </button>
    <span
      class="ml-auto pr-4 font-mono text-[12px] text-muted"
      data-testid="interface-count"
    >
      {shown === allRows.length
        ? `${String(shown)} ${shown === 1 ? "interface" : "interfaces"}`
        : `${String(shown)} of ${String(allRows.length)} interfaces`}
      {#if warnings > 0}
        · {warnings} with warnings
      {/if}
      {#if unspecified > 0}
        · {unspecified} unspecified
      {/if}
    </span>
  </header>

  <div id="{anchor}-body" hidden={closed}>
    {#if allRows.length === 0}
      <p class="px-4 py-3 text-muted" data-testid="interfaces-empty-scope">
        None of the ports of {component.label} are marked external. Set external =
        true on a port to list it here.
      </p>
    {:else if shown === 0}
      <p class="px-4 py-3 text-muted" data-testid="interfaces-empty-filter">
        No interface of {component.label} matches the filters.
      </p>
    {:else}
      <InterfaceTable
        {codeHref}
        {groups}
        scope={component.key}
        {protocols}
        {anchors}
      />
    {/if}
  </div>
</section>

<style>
  .section-header {
    position: sticky;
    top: 0;
    z-index: 10;
    background: var(--color-base-100);
    border-bottom: 1px solid var(--color-line);
    border-top: 1px solid var(--color-line);
  }
</style>
