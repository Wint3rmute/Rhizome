import { describe, expect, it } from "vitest";
import { diagnosticHoverContent } from "./diagnosticHover";

describe("diagnosticHoverContent", () => {
  it("heads the message with the code", () => {
    expect(
      diagnosticHoverContent({ code: "E001", message: "duplicate system" }),
    ).toEqual([{ value: "**[E001]** duplicate system" }]);
  });

  it("appends the reference doc below a separator", () => {
    expect(
      diagnosticHoverContent({
        code: "W001",
        message: "non-leaf",
        doc: "# W001 — Title\n\nBody.\n",
      }),
    ).toEqual([
      { value: "**[W001]** non-leaf\n\n---\n\n# W001 — Title\n\nBody." },
    ]);
  });

  it("ignores blank docs", () => {
    expect(
      diagnosticHoverContent({ code: "W001", message: "m", doc: "  \n " }),
    ).toEqual([{ value: "**[W001]** m" }]);
  });
});
