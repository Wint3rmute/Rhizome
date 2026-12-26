<script lang="ts">
  // The Flows page (see FlowWorkspace.svelte). It is a layout so the list,
  // playback and editing share one mounted canvas: picking a step, a Flow or
  // Edit changes the URL, not the component.
  //
  // - `/flows`: opens the first Flow; a project without Flows says so.
  // - `/flows/<flow>/play/<step>`: plays a step. Links name the Flow and the
  //   step by label, so inserting a step before one keeps its link working;
  //   no step opens the first.
  // - `/flows/<flow>/edit?step=<step>`: edits the Flow at that step.
  import type { Snippet } from "svelte";
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import type { ResolvedPathname } from "$app/types";
  import { projectParams } from "../../../../../vfs/projectId";
  import FlowWorkspace from "./FlowWorkspace.svelte";
  import { withStep } from "./flowEditing";
  import type { LayoutProps } from "./$types";

  let { data, children }: LayoutProps & { children: Snippet } = $props();

  let params = $derived(page.params as Record<string, string | undefined>);
  let flowLabel = $derived(params.flow);
  let mode = $derived<"play" | "edit">(
    page.route.id?.endsWith("/edit") === true ? "edit" : "play",
  );
  let stepLabel = $derived(
    mode === "edit"
      ? (page.url.searchParams.get("step") ?? undefined)
      : params.step,
  );

  // Exit leaves the Flows page for the page the reader came from, however
  // many Flows they opened since. A link opened directly has none and falls
  // back to the project's Overview. (`/flows` is no place to go back to: it
  // opens the first Flow.)
  let returnTo = $state<ResolvedPathname | null>(null);

  afterNavigate(({ from }) => {
    if (from === null) return;
    const base = resolve(
      "/projects/[namespace]/[project]/flows",
      projectParams(data.projectId),
    );
    if (from.url.pathname.startsWith(base)) return;
    returnTo = `${from.url.pathname}${from.url.search}` as ResolvedPathname;
  });

  function exit(): void {
    const overview = `${resolve(
      "/projects/[namespace]/[project]/overview",
      projectParams(data.projectId),
    )}${withStep(page.url.search, undefined)}` as ResolvedPathname;
    void goto(returnTo ?? overview);
  }
</script>

<FlowWorkspace
  projectId={data.projectId}
  {flowLabel}
  {mode}
  {stepLabel}
  search={page.url.search}
  onNavigate={(href, replace) => void goto(href, { replace, reset: false })}
  onExit={exit}
/>
{@render children()}
