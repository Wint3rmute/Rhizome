<script lang="ts">
  import FlowList from "./FlowList.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<FlowList projectId={data.projectId} />
