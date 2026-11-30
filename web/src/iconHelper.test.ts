import { describe, expect, it } from "vitest";
import {
  ALL_ICON_NAMES,
  UNKNOWN_ICON_NAME,
  resolveIcon,
  resolveModelIcon,
  searchIcons,
} from "./iconHelper";

describe("iconHelper", () => {
  it("lists the Lucide icon names", () => {
    expect(ALL_ICON_NAMES.length).toBeGreaterThan(1500);
    for (const name of ["microchip", "server", "database", "wifi", "package"]) {
      expect(ALL_ICON_NAMES).toContain(name);
    }
    // Sorted, so the picker's fallback order is stable.
    expect([...ALL_ICON_NAMES].sort()).toEqual(ALL_ICON_NAMES);
  });

  it("resolves a Lucide name to its SVG elements on the 24-unit grid", () => {
    const icon = resolveIcon("microchip");
    expect(icon?.name).toBe("microchip");
    expect(icon?.nodes.length).toBeGreaterThan(0);
    for (const [tag, attrs] of icon?.nodes ?? []) {
      expect([
        "path",
        "circle",
        "rect",
        "line",
        "polyline",
        "polygon",
        "ellipse",
      ]).toContain(tag);
      expect(typeof attrs).toBe("object");
    }
  });

  it("trims the name but takes no Font Awesome names or prefixes", () => {
    expect(resolveIcon("  server ")?.name).toBe("server");
    // Breaking change in 0.17.0: models are migrated once, never aliased.
    expect(resolveIcon("fa-server")).toBeNull();
    expect(resolveIcon("faServer")).toBeNull();
    expect(resolveIcon("magnifying-glass")).toBeNull();
  });

  it("returns null for nonexistent or empty icon names", () => {
    expect(resolveIcon("")).toBeNull();
    expect(resolveIcon(null)).toBeNull();
    expect(resolveIcon(undefined)).toBeNull();
    expect(resolveIcon("nonexistent-icon-xyz-123")).toBeNull();
  });

  describe("resolveModelIcon", () => {
    it("draws a known name as itself", () => {
      const resolved = resolveModelIcon("satellite-dish");
      expect(resolved?.known).toBe(true);
      expect(resolved?.icon.name).toBe("satellite-dish");
    });

    it("draws an unknown name as the package placeholder, marked unknown", () => {
      const resolved = resolveModelIcon("microchip-xyz");
      expect(resolved?.known).toBe(false);
      expect(resolved?.icon.name).toBe(UNKNOWN_ICON_NAME);
      expect(UNKNOWN_ICON_NAME).toBe("package");
    });

    it("draws nothing for a component without an icon", () => {
      expect(resolveModelIcon("")).toBeNull();
      expect(resolveModelIcon("   ")).toBeNull();
      expect(resolveModelIcon(undefined)).toBeNull();
    });
  });

  describe("searchIcons", () => {
    it("finds icons whose name contains the query", () => {
      const results = searchIcons("chip", 5);
      expect(results.length).toBeGreaterThan(0);
      expect(results[0]?.name).toContain("chip");
      expect(results[0]?.icon.nodes.length).toBeGreaterThan(0);
    });

    it("also finds icons by their Lucide keywords, after name matches", () => {
      // "thermometer" is a name; its "temperature" keyword is not.
      const results = searchIcons("temperature", 50);
      const names = results.map((r) => r.name);
      expect(names).toContain("thermometer");
    });

    it("ranks name matches before keyword-only matches", () => {
      const names = searchIcons("battery", 50).map((r) => r.name);
      const firstKeywordOnly = names.findIndex((n) => !n.includes("battery"));
      const lastNameMatch = names.findLastIndex((n) => n.includes("battery"));
      if (firstKeywordOnly !== -1) {
        expect(lastNameMatch).toBeLessThan(firstKeywordOnly);
      }
    });

    it("respects the limit and lists each icon once", () => {
      const results = searchIcons("arrow", 8);
      expect(results).toHaveLength(8);
      expect(new Set(results.map((r) => r.name)).size).toBe(8);
    });

    it("handles empty or whitespace search queries gracefully", () => {
      expect(searchIcons("")).toEqual([]);
      expect(searchIcons("   ")).toEqual([]);
      expect(searchIcons(null)).toEqual([]);
    });
  });

  // `builtin(name)` throws for a name Lucide doesn't have, which takes the
  // whole page down; catch a typo (or a Font Awesome name) here instead.
  it("knows every icon name the UI asks for, and draws no Font Awesome glyph", () => {
    const sources = import.meta.glob<string>("./**/*.{svelte,ts}", {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const used = new Set<string>();
    for (const [path, text] of Object.entries(sources)) {
      if (path.endsWith(".test.ts")) continue;
      for (const m of text.matchAll(
        /\b(?:builtin|resolveIcon)\("([a-z0-9-]+)"\)/g,
      )) {
        if (m[1] !== undefined) used.add(m[1]);
      }
    }
    expect(used.size).toBeGreaterThan(10);
    const missing = [...used].filter((name) => !ALL_ICON_NAMES.includes(name));
    expect(missing).toEqual([]);

    // Font Awesome glyphs are 512 units tall; Lucide's are 24. An inline
    // `viewBox="0 0 N 512"` is a Font Awesome icon pasted past the helper.
    const fontAwesome = Object.entries(sources)
      .filter(
        ([path, text]) =>
          !path.endsWith(".test.ts") && /viewBox="0 0 \d+ 512"/.test(text),
      )
      .map(([path]) => path);
    expect(fontAwesome).toEqual([]);
  });
});
