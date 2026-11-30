<script lang="ts">
  // One protocol card in the Inventory Browser sidebar: label, a `leaf` badge,
  // the number of ports that use it, and its full name. Purely presentational,
  // the same shape as DefinitionCard.
  import type { ProtocolData } from "../../../../modelView";
  import InventoryCard from "./InventoryCard.svelte";

  let {
    protocol,
    portCount,
    selected = false,
    onselect,
  }: {
    protocol: ProtocolData;
    /** How many ports name this protocol. */
    portCount: number;
    selected?: boolean;
    onselect?: (label: string) => void;
  } = $props();
</script>

<InventoryCard
  title={protocol.label}
  subtitle={protocol.full_name}
  mono
  {selected}
  testid="inventory-protocol-card"
  onclick={() => onselect?.(protocol.label)}
>
  {#snippet badges()}
    {#if protocol.leaf}
      <span class="badge badge-ghost badge-sm">leaf</span>
    {/if}
    <span class="badge badge-ghost badge-sm">
      {portCount}
      {portCount === 1 ? "port" : "ports"}
    </span>
  {/snippet}
</InventoryCard>
