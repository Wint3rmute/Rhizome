<script lang="ts">
  import PanelHeader from "./PanelHeader.svelte";
  import type { DiagnosticJS } from "rhizome";
  import type { ResolvedPathname } from "$app/types";
  import DiagnosticRow from "./DiagnosticRow.svelte";
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";
  import {
    codeLocationQuery,
    diagnosticLocation,
    type Locatable,
  } from "./diagnosticLocation";
  import NetStatus from "./NetStatus.svelte";
  import LockBadge from "./LockBadge.svelte";
  import { projectLock } from "../collab/projectLock.svelte";
  import ScoreBadge from "./ScoreBadge.svelte";
  import WarningLevelSelect from "./WarningLevelSelect.svelte";
  import Splitter from "./modular_ui/Splitter.svelte";
  import { netActivity } from "../netActivity";
  import { liveStatus } from "../liveStatus";
  import {
    BOTTOM_BAR_HEIGHT_FRACTION,
    viewportCap,
  } from "./modular_ui/viewport";
  import {
    collapseDiagnosticsPanel,
    DIAGNOSTICS_MAX_HEIGHT,
    DIAGNOSTICS_MIN_HEIGHT,
    expandDiagnosticsPanel,
    readDiagnosticsLayout,
    resizeDiagnosticsPanel,
    writeDiagnosticsLayout,
  } from "./modular_ui/diagnosticsLayout";
  import { getDiagnosticsPanelRequest } from "../commands/diagnosticsPanelRequest.svelte";

  // Bottom status bar replacing the Overview page's diagnostics sidebar, and the
  // home of the project-wide controls that used to sit in the navbar: collapsed
  // it shows only the counts (or a clean bill of health); clicking anywhere on
  // the strip expands the full diagnostics list above the bar.
  //
  // The strip is a transparent full-bleed button with the content laid over it.
  // A button around the row cannot exclude the strictness select (a `<select>`
  // inside a `<button>` is neither valid markup nor a usable control). So the
  // button is an `absolute inset-0` layer under everything: it spans the bar's
  // full width; the content row above it is `pointer-events-none` so
  // clicks and hover fall through to it. Only the actual controls opt back
  // into pointer events, leaving the gaps around them clickable too. The row
  // needs `relative` for that — a static box paints below a positioned one,
  // and the button must end up under the row, not over it.
  //
  // The button is empty (its content lives above it, outside it), so its
  // accessible name is carried by `aria-label`/`title` instead of its children.
  // One cost of `pointer-events-none` on the row: the score badge's own tooltip
  // never shows — its rounded value is right there in the badge, and the exact
  // one on the Overview page. `cursor-pointer` is set explicitly because neither
  // the browser nor daisyUI gives a button one.
  //
  // The score is the one thing read from a singleton here: only Modeling
  // publishes one (see ScoreBadge), and the bar is the surface that shows it now.
  //
  // Both surfaces are one opaque `bg-chrome`: the strip sits on the app shell
  // and the panel floats over the page, so any translucency — or two
  // different tokens (`bg-base-100` vs `bg-chrome`) — reads as two shades.
  // A blur behind an opaque fill costs a compositing pass for nothing, so
  // there is none: the panel is a docked CAD panel (hairline `border-line`
  // edges, `Pane`-style header), not a floating card. Shadows are reserved
  // for floating surfaces (modals, menus).
  let {
    diagnostics,
    score = null,
    codeHref = null,
  }: {
    /**
     * Only `code`, `message` and the optional `file`/`line` are read, so plain
     * objects (stories, tests) fit.
     */
    diagnostics: (Pick<DiagnosticJS, "code" | "message"> & Locatable)[];
    /** The compiled model's overall score; null hides the badge. */
    score?: { overall_percentage: number } | null;
    /**
     * The project's Code page. Each row's `file:line` links there with
     * `?file=…&line=…`, which opens the file at that line; null leaves the
     * locations as plain text.
     */
    codeHref?: ResolvedPathname | null;
  } = $props();

  /** A row's location label, linked to the Code page when there is one. */
  function rowLocation(
    diagnostic: Locatable,
  ): { label: string; href: ResolvedPathname | null } | null {
    const location = diagnosticLocation(diagnostic);
    if (location === null) return null;
    return {
      label: location.label,
      href:
        codeHref === null
          ? null
          : (`${codeHref}${codeLocationQuery(location)}` as ResolvedPathname),
    };
  }

  // ── Expandable, resizable panel ─────────────────────────────────────────────
  // Open flag + panel height in one serializable store, persisted across
  // reloads. Resizing clamps; toggling preserves the height.
  let barLayout = $state(readDiagnosticsLayout());

  $effect(() => {
    writeDiagnosticsLayout(barLayout);
  });

  let expanded = $derived(barLayout.expanded);

  function toggleExpanded(): void {
    barLayout = expanded
      ? collapseDiagnosticsPanel(barLayout)
      : expandDiagnosticsPanel(barLayout);
  }

  // The palette's "Toggle diagnostics" row (see
  // ../commands/diagnosticsPanelRequest). Starts at the current generation so
  // a request raised before this bar mounted is not replayed on mount.
  let lastHandledPanelRequest = getDiagnosticsPanelRequest().generation;
  $effect(() => {
    const { generation } = getDiagnosticsPanelRequest();
    if (generation === lastHandledPanelRequest) return;
    lastHandledPanelRequest = generation;
    toggleExpanded();
  });

  let toggleLabel = $derived(
    expanded ? "Collapse diagnostics" : "Expand diagnostics",
  );

  let errors = $derived(diagnostics.filter((d) => d.code.startsWith("E")));
  let warnings = $derived(diagnostics.filter((d) => !d.code.startsWith("E")));

  const errorIcon = builtin("x");
  const warningIcon = builtin("triangle-exclamation-point");
  const cleanIcon = builtin("check");
  const hideIcon = builtin("chevron-down");

  // The panel's rows: errors first, warnings after — the order the two each
  // blocks used to hardcode, as one list so both severities render identical
  // row markup.
  let rows = $derived([...errors, ...warnings]);

  // Live network activity: the shared tracker every API call site reports
  // to (see netActivity.ts).
  let activity = $state(netActivity.snapshot());

  $effect(() => {
    const unsubscribe = netActivity.subscribe(() => {
      activity = netActivity.snapshot();
    });
    return unsubscribe;
  });

  // The live connection (see liveStatus.ts), and a clock for the details'
  // "12 s ago", ticking only on a server backend.
  let live = $state(liveStatus.snapshot());
  let now = $state(Date.now());
  $effect(() =>
    liveStatus.subscribe(() => {
      live = liveStatus.snapshot();
      now = Date.now();
    }),
  );
  $effect(() => {
    if (!projectLock.active) return;
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
</script>

<div
  class="app-statusbar relative z-20 border-t border-line bg-chrome text-on-chrome"
  data-testid="diagnostics-status-bar"
>
  {#if expanded}
    <!-- Overlay: floats above the page instead of pushing content up,
         so expanding never shifts the layout. Same `bg-chrome` as the bar
         below, so the two read as one surface; the hairline top border is
         what separates the panel from the page — no shadow, which is
         reserved for floating surfaces.

         The list is VS Code's Problems panel, not a stack of alert badges:
         one dense row per diagnostic — severity glyph, where it points
         (`main.hcl:14`), the code as a monospace underlined link to its
         spec page, then the message (truncated, full text in a tooltip). Rows are
         list items rather than `role="alert"`s: the panel opens on demand
         and its contents are a list to scan, and an alert role would
         announce every row on expand.

         The panel has a fixed persisted height (drag the handle on its top
         edge, or nudge it with Up/Down once focused) instead of hugging
         its content, like a docked tool panel. -->
    <div
      class="absolute inset-x-0 bottom-full flex flex-col overflow-hidden bg-chrome border-b border-line"
      style:height="{barLayout.height}px"
      id="diagnostics-panel"
      data-testid="diagnostics-panel"
    >
      <Splitter
        testid="diagnostics-splitter"
        orientation="vertical"
        panelName="diagnostics"
        value={barLayout.height}
        min={DIAGNOSTICS_MIN_HEIGHT}
        max={DIAGNOSTICS_MAX_HEIGHT}
        responsive={false}
        onresize={(dy) =>
          (barLayout = resizeDiagnosticsPanel(
            barLayout,
            Math.min(
              barLayout.height - dy,
              viewportCap(BOTTOM_BAR_HEIGHT_FRACTION, "height"),
            ),
          ))}
      />
      <!-- Only the content below the splitter scrolls, keeping the resize
           handle pinned to the panel's top edge. -->
      <div class="min-h-0 flex-1 overflow-y-auto">
        <!-- Panel header in the shared Pane chrome: 36px, Inter 13px semibold
             title, icon-only ghost hide control. The
             chevron points down — the direction this panel collapses —
             mirroring how side-pane chevrons point at their rail. The strip
             toggle below stays the primary control. -->
        <PanelHeader title="Diagnostics" inset="pane" bordered={false}>
          {#snippet actions()}
            <button
              type="button"
              class="btn btn-ghost btn-xs btn-square"
              onclick={() => (barLayout = collapseDiagnosticsPanel(barLayout))}
              aria-label="Hide Diagnostics"
              title="Hide Diagnostics"
              aria-expanded="true"
              aria-controls="diagnostics-panel"
            >
              <Icon icon={hideIcon} class="h-4 w-4" />
            </button>
          {/snippet}
        </PanelHeader>
        <ul class="text-sm">
          {#if diagnostics.length === 0}
            <li class="px-3 py-1.5 text-muted">
              No problems detected in this project — Well Done!
            </li>
          {/if}
          {#each rows as diagnostic, i (i)}
            <DiagnosticRow {diagnostic} location={rowLocation(diagnostic)} />
          {/each}
        </ul>
      </div>
    </div>
  {/if}

  <!-- The sandwich: a full-bleed toggle button *under* the content row.
       The row is `pointer-events-none` and only the actual controls opt back
       in, so even the gaps around them toggle the panel. The header comment
       says why the button cannot simply contain the row.

       The row spans the full width with the same gutters as the panel above,
       so the score, the counts and the strictness control line up with the
       panel's content edges — and it still sets the strip's height: the select
       is the tallest thing in it (24px + `py-1`), and the button is sized by
       `inset-0` over the row, not the other way round.

       The row stays one line at every width, so the responsive rules are all
       about what *gives* when space runs short: below `sm` the score badge is
       hidden and the gaps tighten, and the strictness select is capped. What
       never gives is the counts — and
       `overflow-hidden` on their zone means a model with unusually many
       diagnostics clips the score rather than spilling it over the select.
       A missing badge beats two overlapping controls. -->
  <div class="relative text-sm">
    <button
      type="button"
      class="absolute inset-0 cursor-pointer hover:bg-sunken"
      onclick={toggleExpanded}
      aria-expanded={expanded}
      aria-label={toggleLabel}
      title={toggleLabel}
    ></button>
    <div class="relative w-full flex items-stretch pointer-events-none">
      <div
        class="diag-left min-w-0 flex-1 flex items-stretch text-left overflow-hidden"
      >
        {#if diagnostics.length === 0}
          <span class="diag-cell diag-cell--clean">
            <Icon icon={cleanIcon} />
            clean
          </span>
          <span
            class="diag-text-cell text-muted truncate min-w-0 hidden sm:inline-flex"
          >
            No errors, no warnings
          </span>
        {:else}
          <!-- Collapsed the strip carries counts only — no message preview.
               The count blocks never shrink: at phone widths they
               and the strictness control are what is left of the row, and a
               squeezed "2 warnings" reads as a rendering fault. -->
          {#if errors.length > 0}
            <span class="diag-cell diag-cell--error">
              <Icon icon={errorIcon} />
              {errors.length} error{errors.length === 1 ? "" : "s"}
            </span>
          {/if}
          {#if warnings.length > 0}
            <span class="diag-cell diag-cell--warning">
              <Icon icon={warningIcon} />
              {warnings.length} warning{warnings.length === 1 ? "" : "s"}
            </span>
          {/if}
        {/if}
        <ScoreBadge {score} />
      </div>
      <div
        class="flex items-center gap-2 py-1 pl-2 sm:pl-3 pr-4 sm:pr-6 lg:pr-8 pointer-events-none [&>select]:pointer-events-auto [&>.dropdown]:pointer-events-auto"
      >
        <WarningLevelSelect />
        <!-- The project lock, right before the saved indicator. Only on a
             server backend (or while someone holds it, or for a Viewer). -->
        {#if projectLock.active || projectLock.lockedBy !== null || projectLock.role !== null}
          <LockBadge holder={projectLock.lockedBy} />
        {/if}
        <!-- Network status docks at the bar's far right, after the
             strictness control: what the REST calls are doing and, on a
             server backend, the live connection, with its details one click
             away. Hidden below `sm` like the score badge: phones keep the
             one line for counts, chevron and strictness. -->
        <NetStatus
          {activity}
          unsaved={projectLock.projectId !== null &&
            activity.unsaved.includes(projectLock.projectId)}
          live={projectLock.active ? live : null}
          {now}
          onReconnect={() => projectLock.reconnect()}
        />
      </div>
    </div>
  </div>
</div>
