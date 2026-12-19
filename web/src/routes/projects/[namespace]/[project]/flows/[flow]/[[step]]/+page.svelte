<script lang="ts">
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import type { ResolvedPathname } from "$app/types";
  import { projectParams } from "../../../../../../../vfs/projectId";
  import FlowPlayer from "../../FlowPlayer.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();

  // Exit returns to where the reader opened the Flow: the page they came
  // from, unless that was this Flow's own player (a step change) or nothing
  // (a deep link), which fall back to the Flows list.
  let returnTo = $state<string | null>(null);
  let flowsHref = $derived(
    `${resolve(
      "/projects/[namespace]/[project]/flows",
      projectParams(data.projectId),
    )}${page.url.search}` as ResolvedPathname,
  );

  afterNavigate(({ from }) => {
    if (from === null || returnTo !== null) return;
    const player = resolve(
      "/projects/[namespace]/[project]/flows/[flow]/[[step]]",
      { ...projectParams(data.projectId), flow: data.flow, step: "" },
    ).replace(/\/$/, "");
    if (from.url.pathname.startsWith(player)) return;
    returnTo = `${from.url.pathname}${from.url.search}`;
  });

  function exit(): void {
    void goto((returnTo ?? flowsHref) as ResolvedPathname);
  }
</script>

<FlowPlayer
  projectId={data.projectId}
  flowLabel={data.flow}
  stepLabel={data.step}
  search={page.url.search}
  onNavigate={(href) => void goto(href, { reset: false })}
  onExit={exit}
/>
