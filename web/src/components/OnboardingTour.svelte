<script lang="ts">
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  const closeIcon = builtin("x");
  const pad = (n: number) => String(n).padStart(2, "0");
  import * as tour from "@zag-js/tour";
  import { normalizeProps, useMachine } from "@zag-js/svelte";
  import { goto } from "$app/navigation";
  import type { ResolvedPathname } from "$app/types";
  import { untrack } from "svelte";
  import { tourSelector } from "../tour/tourTargets";
  import type { OnboardingStep } from "../tour/steps";

  interface Props {
    /** Zag machine id (unique per tour on the page). */
    id?: string;
    steps: OnboardingStep[];
    /** Increment to (re)start the tour from the first step. */
    startSignal?: number;
    /** Start at this step id instead of the first — the per-step Storybook
      stories use it to screenshot every stop without clicking through. */
    initialStepId?: string | undefined;
  }

  let {
    id = "onboarding",
    steps,
    startSignal = 0,
    initialStepId,
  }: Props = $props();

  function toZagStep(step: OnboardingStep, index: number): tour.StepDetails {
    const last = index === steps.length - 1;
    const targetKey = step.target;
    const hasTarget = targetKey !== undefined;
    return {
      id: step.id,
      title: step.title,
      description: step.description,
      type: hasTarget ? "tooltip" : "dialog",
      target:
        targetKey !== undefined
          ? () =>
              document.querySelector<HTMLElement>(tourSelector(targetKey)) ??
              null
          : undefined,
      placement: step.placement ?? (hasTarget ? "bottom" : "center"),
      backdrop: true,
      arrow: hasTarget,
      actions: [
        ...(index > 0 ? [{ label: "Back", action: "prev" as const }] : []),
        ...(last
          ? [{ label: "Done", action: "dismiss" as const }]
          : [{ label: "Next", action: "next" as const }]),
        ...(last ? [] : [{ label: "Skip", action: "skip" as const }]),
      ],
    };
  }

  const zagSteps = $derived(steps.map(toZagStep));

  const service = useMachine(tour.machine, () => ({
    id,
    steps: zagSteps,
    spotlightRadius: 8,
    // An onboarding tour ends via its own Back/Next/Skip/Done/✕ controls.
    // Outside clicks must not silently kill it (they also make the flow
    // untestable — any focus shift outside the card dismisses the tour).
    closeOnInteractOutside: false,
    onStepChange(details: tour.StepChangeDetails) {
      // Cross-page tours: route to the step's page (no-op when already
      // there). Zag's resolving state waits for the target to mount.
      const href = steps.find((step) => step.id === details.stepId)?.href;
      if (href !== undefined && window.location.pathname !== href)
        void goto(href as ResolvedPathname);
    },
  }));
  const api = $derived(tour.connect(service, normalizeProps));

  $effect(() => {
    const signal = startSignal;
    // Read `api` untracked: starting must only react to the signal, not to
    // every tour state change (api is a fresh object each step).
    // Zag's `start` takes an optional step id (`event.value ?? 0`), so an
    // unknown initialStepId falls back to the first step, never nowhere.
    if (signal > 0) untrack(() => api.start(initialStepId));
  });
</script>

{#if api.open}
  <!-- Fixed overlay root: one stacking context above all page content.
       DOM order (not competing z-indexes) decides paint: backdrop <
       spotlight < positioner. -->
  <div class="tour-root">
    <!-- Dimmed backdrop with a spotlight cutout around the target. -->
    <div {...api.getBackdropProps()} class="tour-backdrop"></div>
    <div {...api.getSpotlightProps()} class="tour-spotlight"></div>

    <!-- Floating card (tooltip) or centered card (dialog). -->
    <div {...api.getPositionerProps()} class="tour-positioner">
      <div {...api.getContentProps()} class="tour-content card">
        {#if api.step?.arrow}
          <div {...api.getArrowProps()} class="tour-arrow">
            <div {...api.getArrowTipProps()} class="tour-arrow-tip"></div>
          </div>
        {/if}
        <div class="flex flex-col gap-2 px-5 py-4">
          <!-- Tour README: the step meter — "STEP 02 / 06" in mono label-sm
               and a row of short bars (done ink, current accent, the rest
               line-strong). -->
          <div class="flex items-center justify-between gap-3">
            <span
              {...api.getProgressTextProps()}
              class="font-mono text-[11px] leading-[14px] font-medium text-muted tabular-nums"
            >
              Step {pad(api.stepIndex + 1)} / {pad(api.totalSteps)}
            </span>
            <span
              class="tour-meter flex items-center gap-[3px]"
              aria-hidden="true"
            >
              {#each { length: api.totalSteps } as _, i (i)}
                <i
                  data-step={i < api.stepIndex
                    ? "done"
                    : i === api.stepIndex
                      ? "current"
                      : "todo"}
                  class="block h-[3px] w-3 {i < api.stepIndex
                    ? 'bg-base-content'
                    : i === api.stepIndex
                      ? 'bg-(--accent)'
                      : 'bg-line-strong'}"
                ></i>
              {/each}
            </span>
          </div>
          <div class="flex items-start justify-between gap-4">
            <h2
              {...api.getTitleProps()}
              class="title text-[15px] leading-[22px] font-semibold"
            >
              {api.step?.title}
            </h2>
            <button
              {...api.getCloseTriggerProps()}
              class="btn btn-ghost btn-xs btn-square"
              aria-label="Close tour"
              title="Close tour"
            >
              <Icon icon={closeIcon} class="h-3.5 w-3.5" />
            </button>
          </div>
          <p {...api.getDescriptionProps()} class="text-sm text-muted">
            {api.step?.description}
          </p>
          <div class="mt-1 flex items-center justify-end gap-3">
            <div class="flex gap-2">
              {#each api.step?.actions ?? [] as action (action.label)}
                <button
                  {...api.getActionTriggerProps({ action })}
                  class={[
                    "btn btn-sm",
                    (action.action === "next" || action.action === "dismiss") &&
                      "btn-primary",
                    (action.action === "prev" || action.action === "skip") &&
                      "btn-ghost",
                  ]}
                >
                  {action.label}
                </button>
              {/each}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Tour README: 340px, surface, a border-strong ink outline, square,
     shadow-overlay — the brutalist frame of buttons and status. */
  .tour-content {
    border: var(--border-strong) solid var(--ink);
    box-shadow: var(--shadow-overlay);
  }
  /* Single fixed stacking context above all page content. The root itself
   never intercepts clicks; the backdrop swallows page clicks while the
   positioner stays interactive. */
  .tour-root {
    position: fixed;
    inset: 0;
    z-index: 60;
    pointer-events: none;
  }
  .tour-backdrop {
    position: absolute;
    inset: 0;
    /* Tour README: a 35% scrim. */
    background: rgb(0 0 0 / 0.35);
    pointer-events: auto;
  }
  .tour-spotlight {
    outline: 2px solid var(--accent);
    outline-offset: 4px;
    pointer-events: none;
  }
  .tour-positioner {
    /* Zag sets pointer-events:none until floating-ui resolves the card
     position; a pending/stuck placement must never leave a
     visible-but-dead card, so the card stays clickable unconditionally. */
    pointer-events: auto !important;
  }
  /* Dialog steps (no target) have no floating coordinates — center them. */
  .tour-positioner[data-type="dialog"] {
    position: fixed;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
  }
  .tour-positioner[data-type="dialog"] .tour-content {
    pointer-events: auto;
    max-width: min(28rem, calc(100vw - 2rem));
  }
  .tour-positioner[data-type="tooltip"] .tour-content {
    max-width: min(22rem, calc(100vw - 2rem));
  }
  /* Netrunner: the card floods electric ultramarine with white text; the
     meter's done bars white, the current one lime; buttons outline in
     white, the primary stays lime; the target ring turns electric. */
  :global([data-theme="netrunner"]) .tour-content {
    background-color: var(--electric);
    color: var(--on-electric);
    border-color: var(--electric);
  }
  :global([data-theme="netrunner"]) .tour-content :global(.text-muted) {
    color: var(--on-electric);
    opacity: 0.85;
  }
  :global([data-theme="netrunner"]) .tour-content :global(.tour-meter i) {
    background-color: color-mix(in oklab, var(--on-electric) 35%, transparent);
  }
  :global([data-theme="netrunner"])
    .tour-content
    :global(.tour-meter i[data-step="done"]) {
    background-color: var(--on-electric);
  }
  :global([data-theme="netrunner"])
    .tour-content
    :global(.tour-meter i[data-step="current"]) {
    background-color: var(--accent-fill);
  }
  :global([data-theme="netrunner"]) .tour-content :global(.btn) {
    --btn-border: var(--on-electric);
    --btn-fg: var(--on-electric);
  }
  :global([data-theme="netrunner"]) .tour-content :global(.btn-ghost) {
    --btn-border: transparent;
  }
  :global([data-theme="netrunner"]) .tour-content :global(.btn-primary) {
    --btn-bg: var(--accent-fill);
    --btn-border: var(--accent-fill);
    --btn-fg: var(--on-accent);
  }
  @media (hover: hover) {
    :global([data-theme="netrunner"]) .tour-content :global(.btn:hover) {
      --btn-bg: var(--on-electric);
      --btn-border: var(--on-electric);
      --btn-fg: var(--electric);
    }
  }
  :global([data-theme="netrunner"]) .tour-spotlight {
    outline-color: var(--electric);
  }
  :global([data-theme="netrunner"]) .tour-arrow {
    --arrow-bg: var(--electric);
  }
  .tour-arrow {
    --arrow-size: 12px;
    --arrow-bg: var(--color-base-100);
  }
  .tour-arrow-tip {
    border-top-width: 1px;
    border-left-width: 1px;
    border-color: var(--color-base-300);
  }
</style>
