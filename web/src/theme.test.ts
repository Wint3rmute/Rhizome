import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  chromeColorFor,
  isDarkTheme,
  isThemeSelection,
  loadSelection,
  nextSelectionOnToggle,
  type ResolvedTheme,
  resolveTheme,
  type ThemeSelection,
} from "./theme";

describe("loadSelection", () => {
  it.each([
    [null, "auto"],
    ["dark", "dark"],
    ["light", "light"],
    ["auto", "auto"],
    [JSON.stringify("dark"), "dark"],
    [JSON.stringify("auto"), "auto"],
    ["{not json", "auto"],
    ["blue", "auto"],
    [JSON.stringify("blue"), "auto"],
    ["  dark  ", "dark"],
    ["netrunner", "netrunner"],
    [JSON.stringify("netrunner"), "netrunner"],
  ])("loadSelection(%j) = %j", (stored, expected) => {
    expect(loadSelection(stored)).toBe(expected);
  });
});

describe("resolveTheme", () => {
  const cases: [ThemeSelection, boolean, ResolvedTheme][] = [
    // selection, prefersDark, expected resolved theme
    ["auto", true, "dark"],
    ["auto", false, "light"],
    ["dark", true, "dark"],
    ["dark", false, "dark"],
    ["light", true, "light"],
    ["light", false, "light"],
    // Netrunner is opt-in: only an explicit pin applies it, whatever the OS says.
    ["netrunner", true, "netrunner"],
    ["netrunner", false, "netrunner"],
  ];
  it.each(cases)(
    "resolveTheme(%s, prefersDark=%s) = %s",
    (selection, prefersDark, expected) => {
      expect(resolveTheme(selection, prefersDark)).toBe(expected);
    },
  );
});

describe("nextSelectionOnToggle", () => {
  it("pins light when toggling away from a resolved dark theme", () => {
    expect(nextSelectionOnToggle("dark")).toBe("light");
  });

  it("pins dark when toggling away from a resolved light theme", () => {
    expect(nextSelectionOnToggle("light")).toBe("dark");
  });

  it("pins light when toggling away from Netrunner, a dark theme", () => {
    expect(nextSelectionOnToggle("netrunner")).toBe("light");
  });
});

describe("isDarkTheme", () => {
  it("counts Netrunner as dark", () => {
    expect(isDarkTheme("dark")).toBe(true);
    expect(isDarkTheme("netrunner")).toBe(true);
    expect(isDarkTheme("light")).toBe(false);
  });
});

describe("auto never resolves to Netrunner", () => {
  it.each([true, false])("prefersDark=%s", (prefersDark) => {
    expect(resolveTheme("auto", prefersDark)).not.toBe("netrunner");
  });
});

describe("isThemeSelection", () => {
  it("accepts only the four known selections", () => {
    expect(isThemeSelection("auto")).toBe(true);
    expect(isThemeSelection("light")).toBe(true);
    expect(isThemeSelection("dark")).toBe(true);
    expect(isThemeSelection("netrunner")).toBe(true);
    expect(isThemeSelection("blue")).toBe(false);
    expect(isThemeSelection("")).toBe(false);
    expect(isThemeSelection(42)).toBe(false);
    expect(isThemeSelection(null)).toBe(false);
  });
});

describe("chromeColorFor", () => {
  it("gives each theme the design system's page ground (the `bg` token)", () => {
    // `--bg` in app.css: the ground behind the app shell, so the toolbar
    // reads as the same surface as the page.
    expect(chromeColorFor("light")).toBe("#F7F7F7");
    expect(chromeColorFor("dark")).toBe("#0A0A0A");
    expect(chromeColorFor("netrunner")).toBe("#0A0A0A");
  });

  it("is what a browser accepts as a theme-color", () => {
    for (const theme of ["light", "dark", "netrunner"] as const) {
      expect(chromeColorFor(theme)).toMatch(/^#[0-9A-F]{6}$/);
    }
  });

  // app.html's pre-paint script cannot import from this module — it runs
  // before any bundle exists — so the two copies of the colour can only be
  // tied together by a test.
  describe("agrees with the literals app.html has to hard-code", () => {
    const appHtml = readFileSync(
      fileURLToPath(new URL("./app.html", import.meta.url)),
      "utf8",
    );

    it("uses the same colours in the pre-paint script's ternary", () => {
      // Every theme but light (dark and Netrunner) shares the black ground.
      expect(chromeColorFor("netrunner")).toBe(chromeColorFor("dark"));
      expect(appHtml).toContain(
        `theme === "light" ? "${chromeColorFor("light")}" : "${chromeColorFor(
          "dark",
        )}"`,
      );
    });

    it("accepts a stored Netrunner selection before first paint", () => {
      expect(appHtml).toContain('trimmed === "netrunner"');
      expect(appHtml).toContain('parsed === "netrunner"');
    });

    it("gives the static tag the dark colour", () => {
      expect(appHtml).toContain(
        `<meta name="theme-color" content="${chromeColorFor("dark")}" />`,
      );
    });
  });
});
