// Whole-line markers for the Code page: each compiler diagnostic for the open
// file becomes one Monaco marker spanning that line (v0, no columns yet).
//
// Diagnostics without a line anchor at column 1 with zero width; diagnostics
// for other files (or with no file) are skipped.

/** Minimal diagnostic shape (`DiagnosticJS` or a plain fixture). */
export interface MarkerSourceDiagnostic {
  file?: string | null | undefined;
  line?: number | null | undefined;
  code: string;
  message: string;
  level: string;
  doc?: string | null | undefined;
}

/** Monaco-compatible marker (numeric severity, no editor import needed). */
export interface DiagnosticMarker {
  severity: 8 | 4;
  message: string;
  code: string;
  source: string;
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
  /** Full reference doc for the hover; empty when unknown. */
  doc: string;
}

/**
 * Map compiler diagnostics to whole-line markers for `targetFile`.
 *
 * `getLineLength` resolves a 1-based line to its text length for the end
 * column; without it the end column falls back to 1 (zero-width anchor).
 */
export function diagnosticsToMarkers(
  diagnostics: readonly MarkerSourceDiagnostic[],
  targetFile: string,
  getLineLength?: (line: number) => number | undefined,
): DiagnosticMarker[] {
  const markers: DiagnosticMarker[] = [];
  for (const diagnostic of diagnostics) {
    if (diagnostic.file !== targetFile) continue;
    if (diagnostic.line == null || diagnostic.line < 1) continue;
    const line = Math.floor(diagnostic.line);
    const length = getLineLength?.(line) ?? 0;
    const endColumn = length > 0 ? length + 1 : 1;
    markers.push({
      severity: diagnostic.level === "Error" ? 8 : 4,
      message: diagnostic.message,
      code: diagnostic.code,
      doc: diagnostic.doc ?? "",
      source: "rhizome",
      startLineNumber: line,
      startColumn: 1,
      endLineNumber: line,
      endColumn,
    });
  }
  return markers;
}
