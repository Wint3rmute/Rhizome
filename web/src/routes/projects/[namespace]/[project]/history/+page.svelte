<script lang="ts">
  import HistoryPage from "../../../../../components/history/HistoryPage.svelte";
  import { hasAccounts } from "../../../../../account/accountState.svelte";
  import { getCurrentProject } from "../../../../../ProjectState.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

{#key data.projectId}
  <HistoryPage
    projectId={data.projectId}
    role={getCurrentProject()?.role ?? null}
    available={hasAccounts()}
  />
{/key}
