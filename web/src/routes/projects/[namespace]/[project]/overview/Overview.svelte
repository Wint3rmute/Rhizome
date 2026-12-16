<script lang="ts">
  // The project at a glance, in columns: what the model looks like (a
  // cycling gallery of its views), what it is made of (the component tree),
  // and how far along it is (the figures and the completion breakdown).
  import EmptyState from "../../../../../components/EmptyState.svelte";
  import PanelHeader from "../../../../../components/PanelHeader.svelte";
  import Tag from "../../../../../components/Tag.svelte";
  import ModelStatsRow from "../../../../../components/ModelStatsRow.svelte";
  import CompletionBreakdown from "../../../../../components/CompletionBreakdown.svelte";
  import type { CategoryScore } from "../../../../../components/CompletionBreakdown.svelte";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import {
    getCurrentProject,
    projectStore,
  } from "../../../../../ProjectState.svelte";
  import { openProjectFs } from "../../../../../vfs/fs";
  import { TOUR_TARGETS } from "../../../../../tour/tourTargets";
  import { listRenderableViews } from "../explore/renderableViews";
  import OverviewComponentTree from "./OverviewComponentTree.svelte";
  import ViewGallery from "./ViewGallery.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { canManage } from "../../../../../vfs/types";
  import { projectPin } from "../../../../../history/pin.svelte";
  import {
    confirmDeleteProject,
    exportProject,
    promptRenameProject,
  } from "../../../../../components/projectActions";
  import { builtin } from "../../../../../iconHelper";
  import { resolve } from "$app/paths";
  import { hasAccounts } from "../../../../../account/accountState.svelte";
  import { projectParams } from "../../../../../vfs/projectId";
  import ActivityFeed from "../../../../../components/account/ActivityFeed.svelte";

  const downloadIcon = builtin("download");
  const settingsIcon = builtin("settings-2");
  const historyIcon = builtin("rotate-ccw-clock");
  const threadsIcon = builtin("messages-square");

  let { projectId }: { projectId: string } = $props();

  // The compiled model is shared with the status bar and every other page (see
  // ProjectModel.svelte); the warning preset it compiles at is read inside the
  // model, so the stats stay reactive to it.
  const projectModel = getProjectModel();

  let output = $derived(projectModel.output);
  let model = $derived(projectModel.model);
  let raw = $derived(projectModel.raw);
  let components = $derived(projectModel.components);
  let systems = $derived(projectModel.systems);
  let score = $derived(projectModel.score);
  // Management acts on the stored project, even when its HCL fails to compile.
  let storedProject = $derived(getCurrentProject());
  let project = $derived(raw?.project);
  let title = $derived(project?.full_name || project?.name || "");

  let leafCount = $derived(components.filter((c) => c.leaf).length);
  let compositeCount = $derived(components.filter((c) => !c.leaf).length);

  // Systems carry their icon only in the raw payload (SystemJS has a label).
  let treeSystems = $derived(
    systems.map((system, i) => ({
      label: system.label,
      icon: raw?.systems?.[i]?.icon,
    })),
  );
  let treeComponents = $derived(
    components.map((c) => ({
      label: c.label,
      parent_component_index: c.parent_component_index,
      parent_system_index: c.parent_system_index,
      icon: c.icon,
      color: c.color,
      full_name: c.full_name,
    })),
  );
  let definitionLabels = $derived(
    (raw?.definitions ?? []).flatMap((i) => {
      const label = raw?.components?.[i]?.label;
      return label === undefined ? [] : [label];
    }),
  );

  // The views with a picture, re-read whenever the sources change, so a view
  // saved in Modeling shows up here on the next visit or edit.
  let views = $state<string[]>([]);
  let viewsLoaded = $state(false);
  $effect(() => {
    const id = projectId;
    void projectModel.output;
    let cancelled = false;
    listRenderableViews(openProjectFs(projectStore, id))
      .then((entries) => {
        if (cancelled) return;
        views = entries.map((entry) => entry.path);
        viewsLoaded = true;
      })
      .catch(() => {
        if (cancelled) return;
        views = [];
        viewsLoaded = true;
      });
    return () => {
      cancelled = true;
    };
  });

  function catTotal(
    cat: { complete: number; partial: number; incomplete: number } | null,
  ) {
    return cat ? cat.complete + cat.partial + cat.incomplete : 0;
  }
  function catPct(cat: { percentage: number } | null) {
    return cat ? Math.round(cat.percentage) : 0;
  }
  function toCat(
    cat:
      | {
          complete: number;
          partial: number;
          incomplete: number;
          percentage: number;
        }
      | null
      | undefined,
  ): CategoryScore {
    return {
      complete: cat?.complete ?? 0,
      partial: cat?.partial ?? 0,
      incomplete: cat?.incomplete ?? 0,
      pct: cat ? Math.round(cat.percentage) : 0,
    };
  }

  let totalPorts = $derived(catTotal(score?.ports ?? null));
  let totalConnections = $derived(catTotal(score?.connections ?? null));
  let overallPct = $derived(score ? Math.round(score.overall_percentage) : 0);
  let completeTotal = $derived(
    score
      ? score.components.complete +
          score.ports.complete +
          score.connections.complete +
          score.messages.complete
      : 0,
  );
  let grandTotal = $derived(
    catTotal(score?.components ?? null) +
      catTotal(score?.ports ?? null) +
      catTotal(score?.connections ?? null) +
      catTotal(score?.messages ?? null),
  );
</script>

{#snippet activity()}
  {#if hasAccounts()}
    <div class="lg:col-span-12">
      <ActivityFeed {projectId} refreshKey={projectModel.output} />
    </div>
  {/if}
{/snippet}

<div class="flex min-h-0 w-full flex-1 flex-col bg-base-200">
  <div class="flex-1 overflow-y-auto">
    <div
      class="mx-auto flex max-w-[1600px] flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8"
    >
      {#if !model}
        <div class="flex justify-center py-16">
          <EmptyState
            icon={builtin("file-code")}
            title="No model loaded"
            description="Open the editor and write some HCL to see your system overview here."
            tour={TOUR_TARGETS.overview}
          >
            {#if output && output.error_count() > 0}
              <div class="alert alert-error mt-2 text-left">
                {output.error_count()} compilation error(s). See the status bar below.
              </div>
            {/if}
          </EmptyState>
        </div>
        {@render activity()}
      {:else}
        <!-- ── Project header ── -->
        {#if title}
          <header
            class="flex flex-wrap items-end gap-x-6 gap-y-3"
            data-testid="overview-header"
          >
            <div class="min-w-0 flex-1">
              <h1
                class="text-[28px] leading-9 font-semibold tracking-[-0.018em] text-base-content"
              >
                {title}
              </h1>
              {#if project?.description}
                <p class="mt-1 max-w-3xl text-[17px] leading-7 text-muted">
                  {project.description}
                </p>
              {/if}
            </div>
            {#if project?.authors && project.authors.length > 0}
              <div class="flex flex-wrap gap-2">
                {#each project.authors as author, i (i)}
                  <Tag>{author}</Tag>
                {/each}
              </div>
            {/if}
          </header>
        {/if}

        <div class="grid grid-cols-1 items-stretch gap-2 lg:grid-cols-12">
          <!-- ── What it looks like ── -->
          <!-- Carries the tour's `overview` anchor: the gallery mounts for every
             compiled model (with an empty state when there are no views), at
             the top of the page, so the Overview stop always has a target in
             view. -->
          <div
            class="flex h-[34rem] flex-col lg:col-span-8"
            data-tour={TOUR_TARGETS.overview}
          >
            <ViewGallery {projectId} {views} loaded={viewsLoaded} />
          </div>

          {@render activity()}

          <!-- ── What it is made of ── -->
          <section
            class="card flex h-[34rem] flex-col overflow-hidden lg:col-span-4 lg:col-start-9 lg:row-start-1"
            aria-labelledby="overview-components-title"
          >
            <PanelHeader title="Components" id="overview-components-title">
              {#snippet actions()}
                <span class="font-mono text-xs text-muted tabular-nums">
                  {components.length}
                </span>
              {/snippet}
            </PanelHeader>
            <div class="min-h-0 flex-1 overflow-y-auto p-3">
              <OverviewComponentTree
                {projectId}
                systems={treeSystems}
                components={treeComponents}
                {raw}
                {definitionLabels}
              />
            </div>
          </section>

          <!-- ── How far along it is ── -->
          <div class="grid lg:col-span-8">
            <CompletionBreakdown
              {overallPct}
              {completeTotal}
              {grandTotal}
              components={toCat(score?.components)}
              ports={toCat(score?.ports)}
              connections={toCat(score?.connections)}
              messages={toCat(score?.messages)}
            />
          </div>
          <div class="grid lg:col-span-4">
            <ModelStatsRow
              vertical
              systemCount={systems.length}
              componentCount={components.length}
              {leafCount}
              {compositeCount}
              portCount={totalPorts}
              portsPct={catPct(score?.ports ?? null)}
              connectionCount={totalConnections}
              connectionsPct={catPct(score?.connections ?? null)}
              {overallPct}
            />
          </div>
        </div>
      {/if}

      <!-- ── Take it with you ── -->
      <!-- Outside the model check: a project that does not compile is
           exactly the one whose files you may want out. -->
      <footer class="flex flex-wrap justify-end gap-2">
        {#if storedProject && storedProject.id === projectId && canManage(storedProject) && !projectPin.pin}
          {@const current = storedProject}
          <div class="flex gap-2 mr-auto">
            <button
              class="btn btn-outline btn-sm"
              onclick={() => promptRenameProject(current)}
            >
              <Icon icon={builtin("pencil")} class="size-4" />
              Rename project
            </button>
            <button
              class="btn btn-outline btn-error btn-sm"
              onclick={() => confirmDeleteProject(current)}
            >
              <Icon icon={builtin("trash-2")} class="size-4" />
              Delete project
            </button>
          </div>
        {/if}
        {#if hasAccounts()}
          <!-- Database mode: every revision and baseline. -->
          <a
            class="btn btn-outline btn-sm"
            href={resolve(
              "/projects/[namespace]/[project]/history",
              projectParams(projectId),
            )}
          >
            <Icon icon={historyIcon} class="h-4 w-4" />
            History
          </a>
          <!-- Database mode: every discussion on the project's views. -->
          <a
            class="btn btn-outline btn-sm"
            href={resolve(
              "/projects/[namespace]/[project]/threads",
              projectParams(projectId),
            )}
          >
            <Icon icon={threadsIcon} class="h-4 w-4" />
            Threads
          </a>
          <!-- Database mode: who may see and edit the project. -->
          <a
            class="btn btn-outline btn-sm"
            href={resolve(
              "/projects/[namespace]/[project]/settings",
              projectParams(projectId),
            )}
          >
            <Icon icon={settingsIcon} class="h-4 w-4" />
            Project settings
          </a>
        {/if}
        <button
          class="btn btn-outline btn-sm"
          title="Download all project files as a zip"
          onclick={() => exportProject(projectId)}
        >
          <Icon icon={downloadIcon} class="h-4 w-4" />
          Export project as zip
        </button>
      </footer>
    </div>
  </div>
</div>
