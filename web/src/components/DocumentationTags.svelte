<script lang="ts">
  import Tag from "./Tag.svelte";

  let { tags, inline = false }: { tags: string[]; inline?: boolean } = $props();
</script>

{#if tags.length}
  <div class="flex flex-wrap gap-1" class:mb-2={!inline}>
    {#each tags as tag, i (i)}
      <Tag>{tag}</Tag>
    {/each}
  </div>
{/if}
