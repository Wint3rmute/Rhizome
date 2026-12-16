<script lang="ts">
  // One duration slider in Settings: a label with the current value, a
  // range from instant to 3 seconds, a hint, and a reset to the default.
  import { TRANSITION_MS_MAX, TRANSITION_MS_MIN } from "../transitionSetting";

  let {
    id,
    label,
    hint,
    value,
    defaultValue,
    onchange,
  }: {
    /** The input's id; also prefixes the value and reset test ids. */
    id: string;
    label: string;
    hint: string;
    value: number;
    defaultValue: number;
    onchange: (ms: number) => void;
  } = $props();

  function format(ms: number): string {
    if (ms <= 0) return "Instant (no animation)";
    if (ms < 1000) return `${String(ms)} ms`;
    const seconds = (ms / 1000)
      .toFixed(2)
      .replace(/0+$/, "")
      .replace(/\.$/, "");
    return `${seconds} s (${String(ms)} ms)`;
  }
</script>

<div class="form-control w-full">
  <label class="label flex flex-wrap justify-between" for={id}>
    <span class="label-text font-medium">{label}</span>
    <span class="label-text-alt tabular-nums" data-testid="{id}-value">
      {format(value)}
    </span>
  </label>
  <input
    {id}
    type="range"
    min={TRANSITION_MS_MIN}
    max={TRANSITION_MS_MAX}
    step="10"
    {value}
    oninput={(e) => onchange(Number(e.currentTarget.value))}
    class="range range-primary w-full mt-2"
    aria-describedby="{id}-help"
  />
  <div class="mt-1 flex items-start justify-between gap-2">
    <p id="{id}-help" class="text-xs text-base-content/60">{hint}</p>
    <button
      type="button"
      class="btn btn-xs btn-ghost shrink-0"
      data-testid="{id}-reset"
      disabled={value === defaultValue}
      onclick={() => onchange(defaultValue)}
    >
      Reset to default
    </button>
  </div>
</div>
