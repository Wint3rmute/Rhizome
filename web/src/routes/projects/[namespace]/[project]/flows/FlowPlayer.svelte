<script lang="ts">
  // Read-only Flow playback (proposal 0008): one step at a time, on the
  // step's saved view, with its targets highlighted. Everything comes from
  // the project sources already in memory (model, views, flows), so playback
  // reads one consistent revision and has no way to write a view back: the
  // camera, highlights and muting live only in the scene built here.
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import { getProjectModel } from "../../../../../ProjectModel.svelte";
  import { toastState } from "../../../../../ToastState.svelte";
  import { copyToClipboard } from "../../../../../clipboard";
  import type { FlowDefinition } from "../../../../../rhizome_wasm_wrapper";
  import { projectParams } from "../../../../../vfs/projectId";
  import EmptyHint from "../../../../../components/EmptyHint.svelte";
  import Markdown from "../../../../../components/Markdown.svelte";
  import DiagramSceneView from "../modeling/DiagramSceneView.svelte";
  import {
    buildFlowScene,
    displayName,
    flowModelOf,
    flowViewOf,
    isTypingTarget,
    missingReason,
    missingTargets,
    resolveStep,
    stepIndexOf,
    viewLayoutsOf,
  } from "./playback";

  let {
    projectId,
    flowLabel,
    stepLabel,
    search = "",
    onNavigate,
    onExit,
  }: {
    projectId: string;
    flowLabel: string;
    /** `undefined` (or "") opens the first step. */
    stepLabel: string | undefined;
    /** Query string to keep on step links (a pinned revision), with `?`. */
    search?: string;
    onNavigate: (href: ResolvedPathname) => void;
    onExit: () => void;
  } = $props();

  const projectModel = getProjectModel();

  let flow = $derived<FlowDefinition | undefined>(
    projectModel.flows.find((candidate) => candidate.label === flowLabel),
  );
  let steps = $derived(flow?.steps ?? []);
  let index = $derived(flow ? stepIndexOf(flow, stepLabel) : undefined);
  let step = $derived(index === undefined ? undefined : steps[index]);

  let layouts = $derived(viewLayoutsOf(projectModel.sources));
  let model = $derived(flowModelOf(projectModel.model));
  let view = $derived.by(() => {
    const layout =
      step?.view === undefined ? undefined : layouts.get(step.view);
    return layout === undefined
      ? undefined
      : flowViewOf(layout, projectModel.model);
  });

  let resolved = $derived(
    step && view ? resolveStep(step, model, view) : undefined,
  );
  let flowScene = $derived(
    resolved && view ? buildFlowScene(resolved, model, view) : undefined,
  );
  let missing = $derived(resolved ? missingTargets(resolved) : []);

  function stepHref(label: string): ResolvedPathname {
    const path = resolve(
      "/projects/[namespace]/[project]/flows/[flow]/[[step]]",
      {
        ...projectParams(projectId),
        flow: flowLabel,
        step: label,
      },
    );
    return `${path}${search}` as ResolvedPathname;
  }

  function go(offset: number): void {
    if (index === undefined) return;
    const next = steps[index + offset];
    if (next) onNavigate(stepHref(next.label));
  }

  let isLast = $derived(index !== undefined && index === steps.length - 1);

  function next(): void {
    if (isLast) onExit();
    else go(1);
  }

  async function copyLink(): Promise<void> {
    if (!step) return;
    const url = new URL(stepHref(step.label), window.location.href).href;
    const copied = await copyToClipboard(url);
    toastState.show(
      copied ? "Step link copied." : "Could not copy the step link.",
      copied ? "success" : "warning",
    );
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    if (isTypingTarget(event.target)) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      go(1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onExit();
    }
  }

  let allStepsOpen = $state(false);
</script>

<svelte:window {onkeydown} />

<div
  data-testid="flow-player"
  class="relative flex-1 min-w-0 min-h-0 w-full h-full bg-base-200 overflow-hidden"
>
  {#if !projectModel.ready}
    <EmptyHint centered>Loading…</EmptyHint>
  {:else if flow === undefined}
    <div class="flex h-full items-center justify-center p-4">
      <div class="card bg-base-100 border border-base-300 w-96">
        <div class="card-body">
          <h2 class="card-title">No Flow named “{flowLabel}”</h2>
          <p>It may have been renamed or deleted.</p>
          <div class="card-actions justify-end">
            <button type="button" class="btn btn-primary" onclick={onExit}>
              Back
            </button>
          </div>
        </div>
      </div>
    </div>
  {:else if step === undefined}
    <!-- A step link whose step is gone: offer the Flow's steps instead. -->
    <div class="flex h-full items-center justify-center p-4">
      <div class="card bg-base-100 border border-base-300 w-[28rem]">
        <div class="card-body" data-testid="flow-step-missing">
          <h2 class="card-title">{displayName(flow)}</h2>
          {#if steps.length === 0}
            <p>This Flow has no steps yet.</p>
          {:else}
            <p>
              This Flow has no step “{stepLabel}”. It may have been renamed or
              deleted. Pick a step to continue:
            </p>
            <ul class="menu w-full">
              {#each steps as candidate, i (candidate.label)}
                <li>
                  <a href={stepHref(candidate.label)}>
                    <span class="badge badge-ghost badge-sm">{i + 1}</span>
                    {displayName(candidate)}
                  </a>
                </li>
              {/each}
            </ul>
          {/if}
          <div class="card-actions justify-end">
            <button type="button" class="btn" onclick={onExit}>Exit</button>
          </div>
        </div>
      </div>
    </div>
  {:else}
    <div class="flow-stage absolute inset-0">
      {#if flowScene}
        <DiagramSceneView
          scene={flowScene.scene}
          focus={flowScene.focus}
          viewKey={step.view ?? null}
          gridVisible
        />
      {:else}
        <div
          class="flex h-full items-center justify-center p-4"
          data-testid="flow-view-missing"
        >
          <EmptyHint>
            {#if step.view === undefined}
              This step names no view.
            {:else}
              The view “{step.view}” does not exist.
            {/if}
          </EmptyHint>
        </div>
      {/if}
    </div>

    <section
      data-testid="flow-step-panel"
      aria-label="Flow step"
      class="card bg-base-100 border border-base-300 shadow-(--shadow-overlay) absolute top-4 left-4 z-10 w-96 max-w-[calc(100%-2rem)] max-h-[calc(100%-2rem)] flex flex-col"
    >
      <!-- Controls first: they stay put however long the step text is. -->
      <div
        class="border-b border-base-300 p-3 flex flex-wrap items-center gap-2"
      >
        <button
          type="button"
          class="btn btn-sm"
          disabled={index === 0}
          onclick={() => go(-1)}
          aria-keyshortcuts="ArrowLeft"
        >
          Previous
        </button>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={next}
          aria-keyshortcuts="ArrowRight"
        >
          {isLast ? "Finish" : "Next"}
        </button>
        <div class="dropdown" class:dropdown-open={allStepsOpen}>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            aria-expanded={allStepsOpen}
            onclick={() => (allStepsOpen = !allStepsOpen)}
          >
            All steps
          </button>
          {#if allStepsOpen}
            <ul
              class="dropdown-content menu bg-base-100 border border-base-300 rounded-box z-20 w-80 max-h-80 flex-nowrap overflow-y-auto p-2 shadow-(--shadow-overlay)"
              aria-label="All steps"
            >
              {#each steps as candidate, i (candidate.label)}
                <li>
                  <a
                    href={stepHref(candidate.label)}
                    class:menu-active={i === index}
                    aria-current={i === index ? "step" : undefined}
                    onclick={() => (allStepsOpen = false)}
                  >
                    <span class="badge badge-ghost badge-sm">{i + 1}</span>
                    {displayName(candidate)}
                  </a>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
        <span class="flex-1"></span>
        <button type="button" class="btn btn-sm btn-ghost" onclick={copyLink}>
          Copy link
        </button>
        <button type="button" class="btn btn-sm btn-ghost" onclick={onExit}>
          Exit
        </button>
      </div>
      <div class="card-body gap-3 min-h-0 overflow-y-auto">
        <div class="flex items-center justify-between gap-2 text-sm">
          <span class="truncate text-base-content/70">{displayName(flow)}</span>
          <span
            class="badge badge-ghost shrink-0"
            data-testid="flow-step-count"
          >
            Step {(index ?? 0) + 1} of {steps.length}
          </span>
        </div>
        <div>
          <h2 class="card-title" data-testid="flow-step-title">
            {displayName(step)}
          </h2>
          {#if step.view !== undefined}
            <p
              class="text-xs text-base-content/60"
              data-testid="flow-step-view"
            >
              View: {step.view}
            </p>
          {/if}
        </div>
        {#if step.description}
          <Markdown content={step.description} />
        {/if}
        {#if missing.length > 0}
          <div role="status" class="alert alert-warning alert-soft text-sm">
            <div>
              <p class="font-medium">Not shown in this view:</p>
              <ul class="list-disc pl-4" data-testid="flow-missing-targets">
                {#each missing as target (target.ref)}
                  <li data-status={target.status}>
                    <code>{target.ref}</code>
                    {missingReason(target)}
                  </li>
                {/each}
              </ul>
            </div>
          </div>
        {/if}
      </div>
    </section>
  {/if}
</div>

<style>
  /* The step's highlights pulse so the eye finds them on a busy view. The
     animation sits on the strokes inside the selection frames, not on the
     frames, whose own transition fades them in and out. */
  .flow-stage :global([data-testid="diagram-selection-frame"] > *),
  .flow-stage
    :global([data-testid="diagram-edge"] path[stroke="var(--accent)"]),
  .flow-stage
    :global([data-testid="diagram-edge"] polygon[fill="var(--accent)"]) {
    animation: flow-pulse 1.4s ease-in-out infinite;
  }

  @keyframes -global-flow-pulse {
    50% {
      opacity: 0.3;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .flow-stage :global([data-testid="diagram-selection-frame"] > *),
    .flow-stage
      :global([data-testid="diagram-edge"] path[stroke="var(--accent)"]),
    .flow-stage
      :global([data-testid="diagram-edge"] polygon[fill="var(--accent)"]) {
      animation: none;
    }
  }
</style>
