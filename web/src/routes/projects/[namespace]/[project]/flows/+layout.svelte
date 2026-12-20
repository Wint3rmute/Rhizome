<script lang="ts">
  // The Flows page (see FlowWorkspace.svelte). It is a layout so the list,
  // playback and editing share one mounted canvas: picking a step, a Flow or
  // Edit changes the URL, not the component.
  //
  // - `/flows`: the list.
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

  let flowsHref = $derived(
    `${resolve(
      "/projects/[namespace]/[project]/flows",
      projectParams(data.projectId),
    )}${page.url.search}` as ResolvedPathname,
  );

  // Exit returns to where the reader opened the Flow: the page they came
  // from, unless that was the Flows page itself or nothing (a deep link),
  // which fall back to the Flows list.
  let returnTo = $state<{ flow: string; href: string } | null>(null);

  afterNavigate(({ from }) => {
    const flow = flowLabel;
    if (flow === undefined) {
      returnTo = null;
      return;
    }
    if (returnTo?.flow === flow || from === null) return;
    // From anywhere on the Flows page (the list, another Flow, this one),
    // Exit goes back to the list.
    const base = resolve(
      "/projects/[namespace]/[project]/flows",
      projectParams(data.projectId),
    );
    if (from.url.pathname.startsWith(base)) return;
    returnTo = { flow, href: `${from.url.pathname}${from.url.search}` };
  });

  function exit(): void {
    const target = returnTo?.flow === flowLabel ? returnTo?.href : undefined;
    void goto((target ?? flowsHref) as ResolvedPathname);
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
