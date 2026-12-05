<script lang="ts">
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  const errorIcon = builtin("x");
  const warningIcon = builtin("triangle-exclamation-point");
  // One diagnostic row, in the app's canonical status-bar format: a severity
  // glyph, where it points (`main.hcl:14`, when the caller passes a
  // location), the code as a monospace link to its SPEC page, and the Markdown
  // message (truncated, with the full text in the tooltip). Extracted from the
  // bottom DiagnosticsStatusBar's expanded panel and shared with the book
  // embed's VerdictPanel so both surfaces render identical rows.
  import { renderMarkdownInline } from "./markdownRenderer";
  import { REPO_URL } from "../links";
  import type { ResolvedPathname } from "$app/types";

  let {
    diagnostic,
    location = null,
    specLink = true,
  }: {
    diagnostic: { code: string; message: string };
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
  } = $props();

  let isError = $derived(diagnostic.code.startsWith("E"));

  function specUrl(code: string): string {
    return `${REPO_URL}/blob/main/SPEC/diagnostics/${code}.md`;
  }
</script>

<li class="flex items-center gap-2 min-w-0 px-3 py-1.5 hover:bg-sunken">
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
      class="link link-hover shrink-0 font-mono text-xs text-base-content/60"
      href={location.href}
      title={`Open ${location.label}`}
      data-testid="diagnostic-location"
    >
      {location.label}
    </a>
  {:else if location}
    <span
      class="shrink-0 font-mono text-xs text-base-content/60"
      data-testid="diagnostic-location"
    >
      {location.label}
    </span>
  {/if}
  {#if specLink}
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
  <span class="truncate min-w-0 flex-1" title={diagnostic.message}>
    <!-- eslint-disable-next-line svelte/no-at-html-tags -- html is escaped by renderMarkdownInline (see markdownRenderer.ts) -->
    {@html renderMarkdownInline(diagnostic.message)}
  </span>
</li>
