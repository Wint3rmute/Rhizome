<script lang="ts">
  import { hasAccounts } from "../account/accountState.svelte";
  import SectionPage from "./SectionPage.svelte";
  import Icon from "./Icon.svelte";
  import { getSelection, setSelection } from "../ThemeState.svelte";
  import type { ThemeSelection } from "../theme";
  import {
    getWarningLevel,
    setWarningLevel,
    warningLevelLabel,
  } from "../WarningLevelState.svelte";
  import {
    getTransitionMs,
    getUndoTransitionMs,
    setTransitionMs,
    setUndoTransitionMs,
    TRANSITION_MS_DEFAULT,
    UNDO_TRANSITION_MS_DEFAULT,
  } from "../TransitionState.svelte";
  import RangeSetting from "./RangeSetting.svelte";
  import { TRANSITION_MS_MIN, TRANSITION_MS_MAX } from "../transitionSetting";
  import {
    getThreadIconSize,
    setThreadIconSize,
  } from "../threads/iconSize.svelte";
  import {
    THREAD_ICON_SIZE_DEFAULT,
    THREAD_ICON_SIZE_MIN,
    THREAD_ICON_SIZE_MAX,
  } from "../threads/iconSizeSetting";
  import { WARNING_LEVELS } from "../rhizome_wasm_wrapper";
  import { resolveIcon } from "../iconHelper";

  let { onstarttour }: { onstarttour: () => void } = $props();

  const tourIcon = resolveIcon("circle-question-mark");

  const THEME_OPTIONS: { value: ThemeSelection; label: string }[] = [
    { value: "auto", label: "Auto (follow browser)" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
    // Opt-in only: "Auto" never picks it.
    { value: "netrunner", label: "Netrunner (dark)" },
  ];
  function formatDuration(ms: number): string {
    if (ms <= 0) return "Instant (no animation)";
    if (ms < 1000) return `${String(ms)} ms`;
    const seconds = (ms / 1000)
      .toFixed(2)
      .replace(/0+$/, "")
      .replace(/\.$/, "");
    return `${seconds} s (${String(ms)} ms)`;
  }

  const durationRange = {
    min: TRANSITION_MS_MIN,
    max: TRANSITION_MS_MAX,
    step: 10,
    format: formatDuration,
  };
</script>

<SectionPage
  section={hasAccounts() ? "Account" : "Preferences"}
  title="Application settings"
  testid="application-settings-page"
>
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

  <RangeSetting
    {...durationRange}
    id="settings-transition"
    label="View transition time"
    hint="Switching between views. 0 is instant, 3000 is 3 seconds. Honors reduced-motion."
    value={getTransitionMs()}
    defaultValue={TRANSITION_MS_DEFAULT}
    onchange={setTransitionMs}
  />

  <RangeSetting
    {...durationRange}
    id="settings-undo-transition"
    label="Undo/redo transition time"
    hint="Nodes moving back or forward on undo and redo, and on edits from others."
    value={getUndoTransitionMs()}
    defaultValue={UNDO_TRANSITION_MS_DEFAULT}
    onchange={setUndoTransitionMs}
  />

  <RangeSetting
    id="settings-thread-icon-size"
    label="Thread icon size"
    hint="Diameter in diagram units. Thread icons zoom with the diagram in Modeling and Explore."
    min={THREAD_ICON_SIZE_MIN}
    max={THREAD_ICON_SIZE_MAX}
    format={(value) => String(value)}
    value={getThreadIconSize()}
    defaultValue={THREAD_ICON_SIZE_DEFAULT}
    onchange={setThreadIconSize}
  />

  <div class="divider my-0"></div>

  <div class="form-control w-full">
    <span class="label-text font-medium">Guided tour</span>
    <p class="mt-1 text-xs text-base-content/60">
      Explore a project step by step. If you have no projects, the tour creates
      the drone example.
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
</SectionPage>
