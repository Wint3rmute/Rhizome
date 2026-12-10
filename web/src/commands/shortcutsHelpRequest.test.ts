import { describe, expect, it } from "vitest";
import {
  getShortcutsHelpRequest,
  requestShortcutsHelp,
} from "./shortcutsHelpRequest.svelte";

describe("shortcutsHelpRequest", () => {
  it("bumps the generation on every request", () => {
    const before = getShortcutsHelpRequest().generation;
    requestShortcutsHelp();
    requestShortcutsHelp();
    expect(getShortcutsHelpRequest().generation).toBe(before + 2);
  });
});
