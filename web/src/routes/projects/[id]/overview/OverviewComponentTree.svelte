<script lang="ts">
  // The Overview's component tree: every system and the components placed
  // in it, nested the way the model nests them. Read-only. Clicking a row
  // opens what it stands for in Inventory: a system itself, an instance the
  // definition it was sourced from (see `definitionLabelForNode`).
  //
  // Built by the same pure `buildComponentTree` the Modeling sidebar uses,
  // without its placement checkboxes and port rows: this page reads the
  // model, it does not edit a view.
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import Icon from "../../../../components/Icon.svelte";
  import Tree from "../../../../components/Tree.svelte";
  import type { TreeNode } from "../../../../components/treeTypes";
  import { builtin, resolveModelIcon } from "../../../../iconHelper";
  import { definitionLabelForNode } from "../inventory/inventory";
  import {
    buildComponentTree,
    type ComponentTreeComponent,
  } from "../modeling/componentTree";
  import { colorToSvgStroke } from "../modeling/visuals";

  interface TreeSystem {
    label: string;
    icon?: string | undefined;
  }
  interface TreeComponent extends ComponentTreeComponent {
    color?: string | undefined;
    full_name?: string | undefined;
  }

  let {
    projectId,
    systems,
    components,
    raw,
    definitionLabels,
  }: {
    projectId: string;
    systems: readonly TreeSystem[];
    components: readonly TreeComponent[];
    /** The compiled model payload, index-aligned with `components`. */
    raw: Parameters<typeof definitionLabelForNode>[0];
    /** Labels Inventory can open as definitions. */
    definitionLabels: readonly string[];
  } = $props();

  const systemIcon = builtin("boxes");
  const componentIcon = builtin("box");

  const DEFINITIONS_ID = "defs";
  const definitionsIcon = builtin("library");

  // Systems first, each with the components placed in it. Components that
  // sit in no system are reusable definitions: they go under one
  // "Definitions" node (collapsed at first) rather than trailing the systems
  // as loose roots that look like duplicates of the placed instances.
  let nodes = $derived.by<TreeNode[]>(() => {
    const roots = buildComponentTree([...systems], [...components]);
    const placed = roots.filter((n) => n.id.startsWith("sys:"));
    const loose = roots.filter((n) => !n.id.startsWith("sys:"));
    if (loose.length === 0) return placed;
    return [
      ...placed,
      {
        id: DEFINITIONS_ID,
        name: "Definitions",
        isExpandable: true,
        children: loose,
      },
    ];
  });
  let selectedId = $state<string | null>(null);

  function componentIndexOrNull(entry: TreeNode): number | null {
    return entry.id === DEFINITIONS_ID ? null : componentIndex(entry);
  }

  function systemIndex(entry: TreeNode): number | null {
    if (!entry.id.startsWith("sys:")) return null;
    const n = Number(entry.id.slice(4));
    return Number.isInteger(n) ? n : null;
  }

  function componentIndex(entry: TreeNode): number | null {
    if (entry.id.startsWith("sys:")) return null;
    const n = Number(entry.id);
    return Number.isInteger(n) ? n : null;
  }

  function inventoryLabel(entry: TreeNode): string | null {
    const sys = systemIndex(entry);
    if (sys !== null) return systems[sys]?.label ?? null;
    const index = componentIndexOrNull(entry);
    if (index === null) return null;
    return definitionLabelForNode(raw, definitionLabels, index);
  }

  function onselect(entry: TreeNode) {
    const label = inventoryLabel(entry);
    if (label === null) return;
    void goto(
      resolve("/projects/[id]/inventory/[...label]", {
        id: projectId,
        label,
      }),
    );
  }
</script>

{#snippet leading(entry: TreeNode)}
  {@const sys = systemIndex(entry)}
  {@const index = componentIndexOrNull(entry)}
  {#if entry.id === DEFINITIONS_ID}
    <Icon icon={definitionsIcon} class="h-3.5 w-3.5 shrink-0 text-muted" />
  {:else if sys !== null}
    <Icon
      icon={resolveModelIcon(systems[sys]?.icon)?.icon ?? systemIcon}
      class="h-3.5 w-3.5 shrink-0 text-base-content"
    />
  {:else if index !== null}
    {@const component = components[index]}
    {@const stroke = colorToSvgStroke(component?.color)}
    <Icon
      icon={resolveModelIcon(component?.icon)?.icon ?? componentIcon}
      class="h-3.5 w-3.5 shrink-0 {stroke ? '' : 'text-base-content'}"
      style={stroke ? `color: ${stroke}` : undefined}
      data-testid="overview-tree-icon"
    />
  {/if}
{/snippet}

<div data-testid="overview-component-tree">
  <Tree
    {nodes}
    bind:selectedId
    rowClass="py-0.5"
    emptyMessage="No systems or components yet."
    showExpandCollapseAll
    initiallyCollapsed={[DEFINITIONS_ID]}
    {leading}
    {onselect}
  />
</div>
