<script lang="ts">
  import CodePage from "./CodePage.svelte";
  import DesktopOnly from "../../../../../components/DesktopOnly.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<DesktopOnly page="Code">
  <CodePage projectId={data.projectId} />
</DesktopOnly>
