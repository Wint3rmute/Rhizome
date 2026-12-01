<script lang="ts">
  // The project's completion score, as the diagnostics bar shows it: mono
  // tabular text at the far left of the strip.
  //
  // It takes the score as a prop instead of reading the ProjectState singleton
  // itself, so it renders whatever it is handed — and renders nothing at all when
  // that is `null`. Which is a real state, not a hypothetical one: only Modeling
  // compiles a model and publishes a score, so on the other project pages the
  // bar's left end is empty by design rather than showing a "0%" that would read
  // as a verdict.
  //
  // It is also hidden below `sm`. At phone width the bar has one line for the
  // counts, the expand chevron and the strictness control, and those three are
  // what the bar is *for*; the score is a summary the Overview page already spells
  // out in full. Above `sm` there is room for it, and it is there.
  //
  // It renders a `<span>`: it sits inside the bar's toggle button, and a `<div>`
  // there would be flow content inside a phrasing-content-only element.
  let {
    score,
  }: {
    /** `null` until some page has compiled a model and published its score. */
    score: { overall_percentage: number } | null;
  } = $props();
</script>

{#if score !== null}
  <!-- Mono tabular text, as in the design system's DiagnosticsBar
       (`SCORE 84%`): a measurement, not a status block. A text cell in the
       full-height strip: centred vertically with 16px side padding. -->
  <span
    class="hidden sm:inline-flex items-center px-4 font-mono text-xs uppercase tracking-[0.06em] tabular-nums text-muted whitespace-nowrap shrink-0"
    title={`Architecture maturity / completion score: ${score.overall_percentage.toFixed(1)}%`}
  >
    Score {score.overall_percentage.toFixed(0)}%
  </span>
{/if}
