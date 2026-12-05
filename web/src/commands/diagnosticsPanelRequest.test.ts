import { describe, expect, it } from "vitest";
import {
  getDiagnosticsPanelRequest,
  requestDiagnosticsPanelToggle,
} from "./diagnosticsPanelRequest.svelte";

describe("diagnosticsPanelRequest", () => {
  it("bumps the generation on every request", () => {
    const before = getDiagnosticsPanelRequest().generation;
    requestDiagnosticsPanelToggle();
    expect(getDiagnosticsPanelRequest().generation).toBe(before + 1);
    requestDiagnosticsPanelToggle();
    expect(getDiagnosticsPanelRequest().generation).toBe(before + 2);
  });
});
