<script lang="ts">
  import Tag from "./Tag.svelte";

  let { tags }: { tags: string[] } = $props();
</script>

{#if tags.length}
  <div class="flex flex-wrap gap-1 mb-2">
    {#each tags as tag, i (i)}
      <Tag>{tag}</Tag>
    {/each}
  </div>
{/if}
