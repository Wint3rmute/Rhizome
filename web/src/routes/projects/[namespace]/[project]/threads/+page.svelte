<script lang="ts">
  import ProjectThreadsPage from "../../../../../components/threads/ProjectThreadsPage.svelte";
  import { hasAccounts } from "../../../../../account/accountState.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

{#key data.projectId}
  <ProjectThreadsPage projectId={data.projectId} available={hasAccounts()} />
{/key}
