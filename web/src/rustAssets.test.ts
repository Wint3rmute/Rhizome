// `rhizome render` draws with the web app's icons and colors, in Rust and
// without a browser. These tests write them down where the Rust crate reads
// them. When Lucide or a theme changes, refresh the two files with
// `just test-web --project unit_tests rustAssets --update`.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_ICON_NAMES, builtin } from "./iconHelper";
import { COLOR_OPTIONS } from "./routes/projects/[namespace]/[project]/modeling/visuals";

const ASSETS = path.resolve(__dirname, "../../crates/rhizome-render/assets");
const THEMES = ["light", "dark", "netrunner"];
const TOKENS = [
  "bg",
  "surface",
  "sunken",
  "line-strong",
  "grid-line",
  "ink",
  "muted",
  "accent",
  "accent-fill",
  "warning",
  "warning-tint",
  "success",
  ...COLOR_OPTIONS,
];

describe("Icons and colors of the Rust renderer", () => {
  it("has every icon that a component can have", async () => {
    const lines = ALL_ICON_NAMES.map((name) => {
      const elements = builtin(name).nodes.map(([tag, attributes]) => {
        const all = Object.entries(attributes);
        const text = all.map(([key, value]) => ` ${key}="${value}"`).join("");
        return `<${tag}${text}/>`;
      });
      return `${name} ${elements.join("")}\n`;
    });
    await expect(lines.join("")).toMatchFileSnapshot(`${ASSETS}/icons.txt`);
  });

  it("has the colors of every theme", async () => {
    const css = await fs.readFile(path.join(__dirname, "app.css"), "utf8");
    const lines = TOKENS.map((token) => {
      const values = THEMES.map((theme) => {
        const start = css.indexOf(`\n[data-theme="${theme}"] {`);
        const block = css.slice(start, css.indexOf("\n}", start));
        const value = new RegExp(`\\n  --${token}: (#[0-9a-f]{6});`).exec(
          block,
        );
        if (!value?.[1]) throw new Error(`no --${token} in ${theme}`);
        return value[1];
      });
      return `${token} ${values.join(" ")}\n`;
    });
    const head = `theme ${THEMES.join(" ")}\n`;
    await expect(head + lines.join("")).toMatchFileSnapshot(
      `${ASSETS}/colors.txt`,
    );
  });
});
