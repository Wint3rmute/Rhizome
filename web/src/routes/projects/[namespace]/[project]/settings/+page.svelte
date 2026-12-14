<script lang="ts">
  import ProjectSettingsPage from "../../../../../components/account/ProjectSettingsPage.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

{#key data.projectId}
  <ProjectSettingsPage projectId={data.projectId} />
{/key}
