<script lang="ts">
  // What a script run came to, docked below the editor: the problems it found
  // (each linked to its line), the files it generated and what it printed.
  // It stays while the user follows a link to another file.
  import type { ResolvedPathname } from "$app/types";
  import type { ScriptLogEntry, ScriptOutputFile } from "rhizome";
  import AccordionItem from "../components/AccordionItem.svelte";
  import DiagnosticRow from "../components/DiagnosticRow.svelte";
  import EmptyHint from "../components/EmptyHint.svelte";
  import Icon from "../components/Icon.svelte";
  import IconButton from "../components/IconButton.svelte";
  import PanelHeader from "../components/PanelHeader.svelte";
  import StatusBadge from "../components/StatusBadge.svelte";
  import {
    codeLocationQuery,
    diagnosticLocation,
    type Locatable,
  } from "../components/diagnosticLocation";
  import { copyToClipboard } from "../clipboard";
  import { downloadBytes } from "../download";
  import { builtin } from "../iconHelper";
  import type { Run } from "./ScriptRunner.svelte";

  let {
    run,
    codeHref,
    onclose,
  }: {
    run: Run;
    /** The project's Code page, which problems link into. */
    codeHref: ResolvedPathname;
    onclose: () => void;
  } = $props();

  let result = $derived(run.result);
  let warnings = $derived(
    result?.problems.filter((problem) => problem.level === "warning").length ??
      0,
  );

  /** How many problems, files and lines are shown. A loop makes more in no time
   * than a page can take. */
  const MAX_ROWS = 1000;

  /** The first of `rows`, and the last one: it may say why the script ended. */
  function shown<T>(rows: T[]): T[] {
    return rows.length <= MAX_ROWS
      ? rows
      : [...rows.slice(0, MAX_ROWS), ...rows.slice(-1)];
  }

  function locationOf(problem: Locatable) {
    const location = diagnosticLocation(problem);
    if (location === null) return null;
    const href = `${codeHref}${codeLocationQuery(location)}`;
    return { label: location.label, href: href as ResolvedPathname };
  }

  function sizeOf(file: ScriptOutputFile): string {
    const bytes = new TextEncoder().encode(file.content).length;
    return bytes < 1024
      ? `${String(bytes)} B`
      : `${(bytes / 1024).toFixed(1)} KB`;
  }

  function download(file: ScriptOutputFile): void {
    const bytes = new TextEncoder().encode(file.content);
    downloadBytes(bytes, file.name, "text/plain;charset=utf-8");
  }

  let copied = $state<string | null>(null);
  async function copy(file: ScriptOutputFile): Promise<void> {
    if (await copyToClipboard(file.content)) copied = file.name;
  }

  const LEVELS: Record<ScriptLogEntry["level"], string> = {
    log: "",
    warning: "text-warning-ink",
    error: "text-error-ink",
  };
</script>

{#snippet heading(title: string)}
  <h3 class="panel-section-title px-4 pt-3 pb-1">{title}</h3>
{/snippet}

{#snippet leftOut(rows: unknown[], what: string)}
  {#if shown(rows).length < rows.length}
    <EmptyHint class="px-4 py-2">
      The first {MAX_ROWS} and the last of {rows.length}
      {what} are shown.
    </EmptyHint>
  {/if}
{/snippet}

<PanelHeader title="Output" inset="pane">
  {#snippet meta()}
    <span class="min-w-0 truncate font-mono text-[13px] text-muted">
      {run.path}
    </span>
    {#if run.failure !== null}
      <StatusBadge status="neutral">No result</StatusBadge>
    {:else if result === null}
      <span class="flex items-center gap-2 text-xs text-muted" role="status">
        <span class="loading loading-spinner loading-xs" aria-hidden="true"
        ></span>
        Running
      </span>
    {:else}
      <span class="contents" role="status">
        <StatusBadge status={result.passed ? "success" : "error"}>
          {result.passed ? "Passed" : "Failed"}
        </StatusBadge>
      </span>
      {#if warnings > 0}
        <span class="shrink-0 text-xs text-muted">
          {warnings === 1 ? "1 warning" : `${String(warnings)} warnings`}
        </span>
      {/if}
    {/if}
  {/snippet}
  {#snippet actions()}
    <IconButton
      icon={builtin("x")}
      label="Close output"
      size="md"
      onclick={onclose}
    />
  {/snippet}
</PanelHeader>
<div class="flex-1 min-h-0 overflow-auto text-sm" data-testid="script-output">
  {#if run.failure !== null}
    <EmptyHint class="px-4 py-3">{run.failure}</EmptyHint>
  {:else if result !== null}
    {#if result.problems.length > 0}
      {@render leftOut(result.problems, "problems")}
      <ul aria-label="Problems">
        {#each shown(result.problems) as problem, i (i)}
          <DiagnosticRow diagnostic={problem} location={locationOf(problem)} />
        {/each}
      </ul>
    {/if}
    {#if result.files.length > 0}
      {@render heading("Files")}
      {@render leftOut(result.files, "files")}
      <ul
        class="divide-y divide-line border-y border-line"
        aria-label="Generated files"
      >
        {#each shown(result.files) as file (file.name)}
          <AccordionItem
            icon="file-text"
            size="sm"
            accordion="script-files"
            testid="script-file"
            open={result.files.length === 1}
          >
            {#snippet summary()}
              <span class="font-mono text-xs">{file.name}</span>
              <span class="ms-2 text-xs text-muted">{sizeOf(file)}</span>
            {/snippet}
            {#snippet details()}
              <pre
                class="max-h-96 overflow-auto bg-sunken p-3 font-mono text-xs">{file.content}</pre>
              <div class="flex gap-2">
                <button class="btn btn-sm" onclick={() => download(file)}>
                  <Icon icon={builtin("download")} class="h-3.5 w-3.5" />
                  Download
                </button>
                <button
                  class="btn btn-sm btn-ghost"
                  onclick={() => void copy(file)}
                >
                  <Icon
                    icon={builtin(copied === file.name ? "check" : "copy")}
                    class="h-3.5 w-3.5"
                  />
                  {copied === file.name ? "Copied" : "Copy"}
                </button>
              </div>
            {/snippet}
          </AccordionItem>
        {/each}
      </ul>
    {/if}
    {#if result.log.length > 0}
      {@render heading("Log")}
      {@render leftOut(result.log, "lines")}
      <ol class="pb-3 font-mono text-[13px]/5" aria-label="Log">
        {#each shown(result.log) as entry, i (i)}
          <li
            class="flex gap-2 px-4 whitespace-pre-wrap wrap-anywhere {LEVELS[
              entry.level
            ]}"
          >
            {#if entry.level !== "log"}
              <Icon
                icon={builtin(
                  entry.level === "error" ? "x" : "triangle-exclamation-point",
                )}
                class="mt-0.75 h-3.5 w-3.5 shrink-0"
              />
              <span class="sr-only">{entry.level}</span>
            {/if}
            <span class="min-w-0">{entry.text}</span>
          </li>
        {/each}
      </ol>
    {/if}
    {#if result.problems.length + result.files.length + result.log.length === 0}
      <EmptyHint class="px-4 py-3">
        The script reported no problems and printed nothing.
      </EmptyHint>
    {/if}
  {/if}
</div>
