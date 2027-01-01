<script lang="ts">
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  const errorIcon = builtin("x");
  const warningIcon = builtin("triangle-exclamation-point");
  // One diagnostic row, in the app's canonical status-bar format: a severity
  // glyph, where it points (`main.hcl:14`, when the caller passes a
  // location), the code as a monospace link to its SPEC page, and the message
  // (truncated, with the full text in the tooltip). Extracted from the
  // bottom DiagnosticsStatusBar's expanded panel and shared with the book
  // embed's VerdictPanel so both surfaces render identical rows.
  //
  // A problem a project script reports has no code: `level` gives the severity
  // then, and the message is the script's own text, shown as it is and in full.
  import { renderMessage } from "./markdownRenderer";
  import { REPO_URL } from "../links";
  import type { ResolvedPathname } from "$app/types";

  let {
    diagnostic,
    location = null,
    specLink = true,
    wrap = false,
    selected = false,
    onselect,
  }: {
    diagnostic:
      | { code: string; message: string }
      | { code?: undefined; level: string; message: string };
    /**
     * Where the diagnostic points (`main.hcl:14`). With an `href` the label
     * links there (the Code page, scrolled to the line); without one it is
     * plain text. Null hides it (the book embed, project-wide diagnostics).
     */
    location?: { label: string; href: ResolvedPathname | null } | null;
    /**
     * Whether the code links to its SPEC page. False for a code that has none
     * (a page's own notice), which is then plain text.
     */
    specLink?: boolean;
    /** Show the whole message in compact cards. */
    wrap?: boolean;
    /** Marks the row as the one chosen with `onselect`. */
    selected?: boolean;
    /** Makes the message a button, which shows it in full. */
    onselect?: () => void;
  } = $props();

  let isError = $derived(
    diagnostic.code === undefined
      ? diagnostic.level === "error"
      : diagnostic.code.startsWith("E"),
  );

  function specUrl(code: string): string {
    return `${REPO_URL}/blob/main/SPEC/diagnostics/${code}.md`;
  }
</script>

<li
  class="flex gap-2 min-w-0 px-3 py-1.5 {selected
    ? 'bg-accent-tint'
    : 'hover:bg-sunken'} {diagnostic.code === undefined || onselect || wrap
    ? 'items-baseline'
    : 'items-center'}"
>
  <span
    class="grid w-4 shrink-0 place-items-center {isError
      ? 'text-error-ink'
      : 'text-warning-ink'}"
    aria-hidden="true"
  >
    <Icon icon={isError ? errorIcon : warningIcon} class="h-3.5 w-3.5" />
  </span>
  {#if location?.href}
    <a
      class="link link-hover shrink-0 font-mono text-xs text-muted"
      href={location.href}
      title={`Open ${location.label}`}
      data-testid="diagnostic-location"
    >
      {location.label}
    </a>
  {:else if location}
    <span
      class="shrink-0 font-mono text-xs text-muted"
      data-testid="diagnostic-location"
    >
      {location.label}
    </span>
  {/if}
  {#if diagnostic.code === undefined}
    <span class="sr-only">{isError ? "Error" : "Warning"}</span>
  {:else if specLink}
    <a
      class="link underline shrink-0 font-mono text-xs"
      target="_blank"
      rel="external noopener noreferrer"
      href={specUrl(diagnostic.code)}
      title={`Open the ${diagnostic.code} spec`}
    >
      {diagnostic.code}
    </a>
  {:else}
    <span class="shrink-0 font-mono text-xs">{diagnostic.code}</span>
  {/if}
  {#if diagnostic.code === undefined}
    <span class="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">
      {diagnostic.message}
    </span>
  {:else if onselect}
    <button
      type="button"
      class="min-w-0 flex-1 text-left wrap-anywhere"
      aria-pressed={selected}
      onclick={onselect}
    >
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- html is escaped by renderMessage (see markdownRenderer.ts) -->
      {@html renderMessage(diagnostic.message)}
    </button>
  {:else}
    <!-- A code span is taller than the line. The padding keeps its frame from
         being cut off without making the row taller. -->
    <span
      class="min-w-0 flex-1 -my-0.5 py-0.5 {wrap
        ? 'wrap-anywhere'
        : 'truncate'}"
      title={wrap ? undefined : diagnostic.message}
    >
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- html is escaped by renderMessage (see markdownRenderer.ts) -->
      {@html renderMessage(diagnostic.message)}
    </span>
  {/if}
</li>
