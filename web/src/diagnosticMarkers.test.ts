import { describe, expect, it } from "vitest";
import { diagnosticsToMarkers } from "./diagnosticMarkers";

describe("diagnosticsToMarkers", () => {
  it("maps one diagnostic to a whole-line marker", () => {
    const markers = diagnosticsToMarkers(
      [
        {
          file: "main.hcl",
          anchorLine: 14,
          code: "E001",
          message: "duplicate",
          level: "Error",
          hover: "**[E001]** duplicate",
        },
      ],
      "main.hcl",
      () => 10,
    );
    expect(markers).toEqual([
      {
        severity: 8,
        message: "duplicate",
        code: "E001",
        hover: "**[E001]** duplicate",
        source: "rhizome",
        startLineNumber: 14,
        startColumn: 1,
        endLineNumber: 14,
        endColumn: 11,
      },
    ]);
  });

  it("maps warnings to severity 4 and skips other files", () => {
    const markers = diagnosticsToMarkers(
      [
        {
          file: "main.hcl",
          anchorLine: 2,
          code: "W001",
          message: "non-leaf",
          level: "Warning",
          hover: "h",
        },
        {
          file: "views/main.hcl",
          anchorLine: 2,
          code: "W001",
          message: "elsewhere",
          level: "Warning",
          hover: "h",
        },
        {
          file: null,
          anchorLine: 1,
          code: "E000",
          message: "wide",
          level: "Error",
          hover: "h",
        },
      ],
      "main.hcl",
    );
    expect(markers).toEqual([
      {
        severity: 4,
        message: "non-leaf",
        code: "W001",
        hover: "h",
        source: "rhizome",
        startLineNumber: 2,
        startColumn: 1,
        endLineNumber: 2,
        endColumn: 1,
      },
    ]);
  });

  it("keeps a diagnostic with no line, anchored where core says", () => {
    const markers = diagnosticsToMarkers(
      [
        {
          file: "views/empty.hcl",
          anchorLine: 1,
          code: "E016",
          message: "no view block",
          level: "Error",
          hover: "h",
        },
      ],
      "views/empty.hcl",
    );
    expect(markers.map((m) => m.startLineNumber)).toEqual([1]);
  });
});
