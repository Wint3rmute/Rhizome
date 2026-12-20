<script lang="ts">
  // One protocol card in the Inventory Browser sidebar: label, a `leaf` badge,
  // the number of ports that use it, and its full name. Purely presentational,
  // the same shape as DefinitionCard.
  import Tag from "../../../../../components/Tag.svelte";
  import type { ProtocolData } from "../../../../../modelView";
  import ListCard from "../../../../../components/ListCard.svelte";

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

<ListCard
  title={protocol.label}
  subtitle={protocol.full_name}
  mono
  {selected}
  testid="inventory-protocol-card"
  onclick={() => onselect?.(protocol.label)}
>
  {#snippet badges()}
    {#if protocol.leaf}
      <Tag tone="quiet">leaf</Tag>
    {/if}
    <Tag tone="quiet">
      {portCount}
      {portCount === 1 ? "port" : "ports"}
    </Tag>
  {/snippet}
</ListCard>
