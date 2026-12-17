<script lang="ts">
  let {
    id,
    min,
    max,
    step = 1,
    format,
    label,
    hint,
    value,
    defaultValue,
    onchange,
  }: {
    /** The input's id; also prefixes the value and reset test ids. */
    id: string;
    min: number;
    max: number;
    step?: number;
    format: (value: number) => string;
    label: string;
    hint: string;
    value: number;
    defaultValue: number;
    onchange: (value: number) => void;
  } = $props();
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
    {min}
    {max}
    {step}
    {value}
    oninput={(e) => onchange(Number(e.currentTarget.value))}
    class="range range-primary w-full mt-2"
    aria-valuetext={format(value)}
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
