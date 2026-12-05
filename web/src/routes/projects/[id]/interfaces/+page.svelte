<script lang="ts">
  import Interfaces from "./Interfaces.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<Interfaces projectId={data.projectId} />
