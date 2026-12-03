import { describe, expect, it } from "vitest";
import { diagnosticsToMarkers } from "./diagnosticMarkers";

describe("diagnosticsToMarkers", () => {
  it("maps one diagnostic to a whole-line marker", () => {
    const markers = diagnosticsToMarkers(
      [
        {
          file: "system.hcl",
          line: 14,
          code: "E001",
          message: "duplicate",
          level: "Error",
        },
      ],
      "system.hcl",
      () => 10,
    );
    expect(markers).toEqual([
      {
        severity: 8,
        message: "duplicate",
        code: "E001",
        doc: "",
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
          file: "system.hcl",
          line: 2,
          code: "W001",
          message: "non-leaf",
          level: "Warning",
        },
        {
          file: "views/main.hcl",
          line: 2,
          code: "W001",
          message: "elsewhere",
          level: "Warning",
        },
        { file: null, line: 1, code: "E000", message: "wide", level: "Error" },
        {
          file: "system.hcl",
          line: null,
          code: "E016",
          message: "noline",
          level: "Error",
        },
      ],
      "system.hcl",
    );
    expect(markers).toEqual([
      {
        severity: 4,
        message: "non-leaf",
        code: "W001",
        doc: "",
        source: "rhizome",
        startLineNumber: 2,
        startColumn: 1,
        endLineNumber: 2,
        endColumn: 1,
      },
    ]);
  });
});
