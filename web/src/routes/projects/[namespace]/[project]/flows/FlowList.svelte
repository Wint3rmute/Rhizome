<script lang="ts">
  // The project's Flows and their steps, each step a link into playback.
  // Authoring arrives with proposal 0008 step 4; until then Flows are
  // written as `flows/*.hcl` files in the Code editor.
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import type { ResolvedPathname } from "$app/types";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import Markdown from "../../../../../components/Markdown.svelte";
  import { projectParams } from "../../../../../vfs/projectId";
  import { displayName } from "./playback";

  let { projectId }: { projectId: string } = $props();

  const projectModel = getProjectModel();

  function stepHref(flow: string, step: string): ResolvedPathname {
    const path = resolve(
      "/projects/[namespace]/[project]/flows/[flow]/[[step]]",
      { ...projectParams(projectId), flow, step },
    );
    return `${path}${page.url.search}` as ResolvedPathname;
  }
</script>

<div class="flex-1 min-h-0 overflow-y-auto p-6" data-testid="flow-list">
  <div class="mx-auto max-w-3xl flex flex-col gap-4">
    <h1 class="text-2xl font-semibold">Flows</h1>
    {#if !projectModel.ready}
      <EmptyHint>Loading…</EmptyHint>
    {:else if projectModel.flows.length === 0}
      <EmptyHint>
        This project has no Flows. Add one as a <code>flows/*.hcl</code> file.
      </EmptyHint>
    {:else}
      {#each projectModel.flows as flow (flow.label)}
        <section
          class="card bg-base-100 border border-base-300"
          aria-label={displayName(flow)}
        >
          <div class="card-body">
            <h2 class="card-title">{displayName(flow)}</h2>
            {#if flow.description}
              <Markdown content={flow.description} />
            {/if}
            <ol class="menu w-full">
              {#each flow.steps ?? [] as step, i (step.label)}
                <li>
                  <a href={stepHref(flow.label, step.label)}>
                    <span class="badge badge-ghost badge-sm">{i + 1}</span>
                    <span class="flex-1">{displayName(step)}</span>
                    {#if step.view}
                      <span class="text-xs text-base-content/60">
                        {step.view}
                      </span>
                    {/if}
                  </a>
                </li>
              {/each}
            </ol>
            {#if (flow.steps ?? []).length > 0}
              <div class="card-actions justify-end">
                <a
                  class="btn btn-primary btn-sm"
                  href={stepHref(flow.label, flow.steps?.[0]?.label ?? "")}
                >
                  Play
                </a>
              </div>
            {/if}
          </div>
        </section>
      {/each}
    {/if}
  </div>
</div>
