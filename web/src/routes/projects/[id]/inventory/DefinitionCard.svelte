<script lang="ts">
  // One entity card in the Inventory Browser sidebar: icon, label, completion
  // + level badges, and a short full name. Purely presentational. A
  // component without an icon shows the `package` placeholder, as an unknown
  // icon name does.
  import {
    builtin,
    resolveModelIcon,
    UNKNOWN_ICON_NAME,
  } from "../../../../iconHelper";
  import InventoryCard from "./InventoryCard.svelte";
  import {
    completionBadge,
    definitionDepth,
    type InventoryDefinition,
  } from "./inventory";

  let {
    definition,
    selected = false,
    showLevel = true,
    onselect,
  }: {
    definition: InventoryDefinition;
    selected?: boolean;
    /** Systems are not leveled — hide the `L…` badge for them. */
    showLevel?: boolean;
    onselect?: (label: string) => void;
  } = $props();

  let icon = $derived(
    resolveModelIcon(definition.icon)?.icon ?? builtin(UNKNOWN_ICON_NAME),
  );
  let depth = $derived(definitionDepth(definition));
  let badge = $derived(completionBadge(definition));

  let badgeClass = $derived(
    badge.kind === "specified"
      ? "badge-success"
      : badge.kind === "partial"
        ? "badge-warning"
        : "badge-ghost",
  );
  let badgeText = $derived(
    badge.kind === "draft" ? "Draft" : `${badge.percent}% Specified`,
  );
</script>

<InventoryCard
  title={definition.label}
  subtitle={definition.full_name}
  {icon}
  {selected}
  testid="inventory-card"
  onclick={() => onselect?.(definition.label)}
>
  {#snippet badges()}
    <span class="badge {badgeClass} badge-sm badge-soft font-medium">
      {badgeText}
    </span>
    {#if showLevel}
      <span class="badge badge-ghost badge-sm">L{depth}</span>
    {/if}
  {/snippet}
</InventoryCard>
