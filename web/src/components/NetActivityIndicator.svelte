<script lang="ts">
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  const spinnerIcon = builtin("loader-circle");
  const alertIcon = builtin("triangle-exclamation-point");
  // Presentational network-activity pill: spinner plus the current label.
  // The live state comes from the `netActivity` singleton via the parent
  // (DiagnosticsStatusBar); stories and tests pass explicit props instead,
  // so the visuals stay deterministic without touching global state.
  let {
    label,
    error = null,
    fading = false,
  }: {
    /** Active (or final, while fading) label, e.g. `Uploading…`. */
    label: string;
    /** Error label when the last settle failed, else null. */
    error?: string | null;
    /** True while the settled label is fading out. */
    fading?: boolean;
  } = $props();

  let shown = $derived(error ?? label);
  let isError = $derived(error !== null);
</script>

<span
  role="status"
  data-testid="net-activity"
  data-fading={fading ? "true" : "false"}
  data-error={isError ? "true" : "false"}
  class="inline-flex items-center gap-1.5 text-xs transition-opacity duration-500 motion-reduce:transition-none {fading
    ? 'opacity-0'
    : 'opacity-100'} {isError ? 'text-error-ink' : 'text-base-content/60'}"
>
  {#if !isError}
    <!-- Progress README: Lucide loader-circle, once per 0.8s; still under
         reduced motion (which also keeps the VRT capture stable). -->
    <Icon
      icon={spinnerIcon}
      data-testid="net-activity-spinner"
      class="h-3.5 w-3.5 animate-[spin_0.8s_linear_infinite] motion-reduce:animate-none"
    />
  {:else}
    <Icon icon={alertIcon} class="h-3.5 w-3.5" />
  {/if}
  <span>{shown}</span>
</span>
