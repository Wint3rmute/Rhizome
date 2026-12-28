import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import tokens from "../../design/tokens.json";
import {
  chromeColorFor,
  isDarkTheme,
  isThemeSelection,
  loadSelection,
  nextSelectionOnCycle,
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

describe("nextSelectionOnCycle", () => {
  it("cycles light → dark → netrunner → light", () => {
    expect(nextSelectionOnCycle("light")).toBe("dark");
    expect(nextSelectionOnCycle("dark")).toBe("netrunner");
    expect(nextSelectionOnCycle("netrunner")).toBe("light");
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
    // The ground behind the app shell, so the toolbar reads as the same
    // surface as the page.
    for (const theme of ["light", "dark", "netrunner"] as const) {
      expect(chromeColorFor(theme).toLowerCase()).toBe(tokens.colors.bg[theme]);
    }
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
