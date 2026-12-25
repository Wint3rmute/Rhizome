<script lang="ts">
  import { page } from "$app/state";
  import ConnectionPage from "./ConnectionPage.svelte";
  import type { LayoutProps } from "./$types";
  let { data, children }: LayoutProps = $props();
</script>

<ConnectionPage
  projectId={data.projectId}
  name={page.params.connection ?? null}
  scope={page.url.searchParams.get("scope")}
/>
{@render children()}
