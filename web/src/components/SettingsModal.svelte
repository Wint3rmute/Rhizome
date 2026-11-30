<script lang="ts">
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import { getSelection, setSelection } from "../ThemeState.svelte";
  import type { ThemeSelection } from "../theme";
  import {
    getWarningLevel,
    setWarningLevel,
    warningLevelLabel,
  } from "../WarningLevelState.svelte";
  import {
    getTransitionMs,
    resetTransitionMs,
    setTransitionMs,
    TRANSITION_MS_DEFAULT,
    TRANSITION_MS_MAX,
    TRANSITION_MS_MIN,
  } from "../TransitionState.svelte";
  import { WARNING_LEVELS } from "../rhizome_wasm_wrapper";
  import { resolveIcon } from "../iconHelper";

  let {
    open = false,
    onclose = () => {},
    onstarttour = () => {},
  }: {
    open?: boolean;
    onclose?: () => void;
    /** Starts the guided tour (provided by the navbar, which owns projects/navigation). */
    onstarttour?: () => void;
  } = $props();

  const tourIcon = resolveIcon("circle-question-mark");

  const THEME_OPTIONS: { value: ThemeSelection; label: string }[] = [
    { value: "auto", label: "Auto (follow browser)" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
    // Opt-in only: "Auto" never picks it.
    { value: "netrunner", label: "Netrunner (dark)" },
  ];

  function transitionLabel(ms: number): string {
    if (ms <= 0) return "Instant (no animation)";
    if (ms < 1000) return `${String(ms)} ms`;
    const seconds = (ms / 1000)
      .toFixed(2)
      .replace(/0+$/, "")
      .replace(/\.$/, "");
    return `${seconds} s (${String(ms)} ms)`;
  }
</script>

<Modal
  {open}
  {onclose}
  title="Settings"
  testid="settings-modal"
  width="md"
  closeLabel="Close settings"
>
  <div class="overflow-y-auto flex-1 py-4 flex flex-col gap-5">
    <div class="form-control w-full">
      <label class="label" for="settings-theme">
        <span class="label-text font-medium">Theme</span>
      </label>
      <select
        id="settings-theme"
        class="select w-full"
        value={getSelection()}
        onchange={(e) => setSelection(e.currentTarget.value as ThemeSelection)}
      >
        {#each THEME_OPTIONS as opt (opt.value)}
          <option value={opt.value}>{opt.label}</option>
        {/each}
      </select>
      <p class="mt-1 text-xs text-base-content/60">
        Auto follows the browser preference.
      </p>
    </div>

    <div class="form-control w-full">
      <label class="label" for="settings-warning-level">
        <span class="label-text font-medium">Compiler error level</span>
      </label>
      <select
        id="settings-warning-level"
        class="select w-full"
        value={getWarningLevel()}
        onchange={(e) => setWarningLevel(e.currentTarget.value)}
      >
        {#each WARNING_LEVELS as level (level)}
          <option value={level}>{warningLevelLabel(level)}</option>
        {/each}
      </select>
      <p class="mt-1 text-xs text-base-content/60">
        Gates which warnings the compiler reports. Errors always show.
      </p>
    </div>

    <div class="form-control w-full">
      <label class="label" for="settings-transition">
        <span class="label-text font-medium">Diagram transition time</span>
        <span
          class="label-text-alt tabular-nums"
          data-testid="settings-transition-value"
        >
          {transitionLabel(getTransitionMs())}
        </span>
      </label>
      <input
        id="settings-transition"
        type="range"
        min={TRANSITION_MS_MIN}
        max={TRANSITION_MS_MAX}
        step="10"
        value={getTransitionMs()}
        oninput={(e) => setTransitionMs(Number(e.currentTarget.value))}
        class="range range-primary"
        aria-describedby="settings-transition-help"
      />
      <div class="mt-1 flex items-start justify-between gap-2">
        <p id="settings-transition-help" class="text-xs text-base-content/60">
          0 is instant, 3000 is 3 seconds. Honors reduced-motion.
        </p>
        <button
          type="button"
          class="btn btn-xs btn-ghost shrink-0"
          data-testid="settings-transition-reset"
          disabled={getTransitionMs() === TRANSITION_MS_DEFAULT}
          onclick={resetTransitionMs}
        >
          Reset to default
        </button>
      </div>
    </div>

    <div class="divider my-0"></div>

    <div class="form-control w-full">
      <span class="label-text font-medium">Guided tour</span>
      <p class="mt-1 text-xs text-base-content/60">
        Walks through every workspace page with the drone example.
      </p>
      <button
        type="button"
        class="btn btn-outline w-full mt-2"
        onclick={onstarttour}
        aria-label="Start the guided tour"
      >
        {#if tourIcon}
          <Icon icon={tourIcon} class="w-4 h-4" />
        {/if}
        Start tour
      </button>
    </div>
  </div>
</Modal>
