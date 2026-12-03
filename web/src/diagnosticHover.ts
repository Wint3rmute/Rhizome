// Hover body for a compiler diagnostic: its code and message, then the full
// reference doc (`DiagnosticJS.doc`, the SPEC/diagnostics/*.md text) below a
// separator. Mirrors the `rhizome lsp` hover.

/** Minimal diagnostic shape (`DiagnosticJS` or a plain fixture). */
export interface HoverSourceDiagnostic {
  code: string;
  message: string;
  doc?: string | null | undefined;
}

/**
 * Monaco hover contents for one diagnostic. Without a doc the hover is just
 * the headed message (fixtures, or a code the WASM build does not know).
 */
export function diagnosticHoverContent(
  diagnostic: HoverSourceDiagnostic,
): { value: string }[] {
  const header = `**[${diagnostic.code}]** ${diagnostic.message}`;
  const doc = diagnostic.doc?.trim();
  if (!doc) return [{ value: header }];
  return [{ value: `${header}\n\n---\n\n${doc}` }];
}
