import { describe, expect, it } from "vitest";
import {
  type AnnotationSvgLine,
  annotationSvgLines,
  annotationSvgLineText,
  safeLinkHref,
} from "./annotationMarkdown";

function texts(lines: AnnotationSvgLine[]): string[] {
  return lines.map(annotationSvgLineText);
}

describe("annotationSvgLines", () => {
  it("renders plain text as a single line", () => {
    const lines = annotationSvgLines("New note");
    expect(lines).toHaveLength(1);
    expect(texts(lines)).toEqual(["New note"]);
  });

  it("renders bold and italic inline spans", () => {
    const lines = annotationSvgLines("Hello **bold** and *it*");
    expect(lines).toHaveLength(1);
    const spans = lines[0]?.spans ?? [];
    expect(spans.find((s) => s.text === "bold")?.bold).toBe(true);
    expect(spans.find((s) => s.text === "it")?.italic).toBe(true);
    expect(texts(lines)).toEqual(["Hello bold and it"]);
  });

  it("renders strikethrough, code and link spans", () => {
    const lines = annotationSvgLines("~~gone~~ `code` [label](https://x)");
    const flat = lines[0]?.spans ?? [];
    expect(flat.find((s) => s.text === "gone")?.strike).toBe(true);
    expect(flat.find((s) => s.text === "code")?.code).toBe(true);
    expect(flat.find((s) => s.text === "label")?.link).toBe(true);
    expect(texts(lines)).toEqual(["gone code label"]);
  });

  it("carries a link's target on each of its runs", () => {
    const lines = annotationSvgLines(
      "see [issue **#42**](https://example.com/issues/42)",
    );
    const linked = (lines[0]?.spans ?? []).filter((s) => s.link === true);
    expect(linked.map((s) => s.text)).toEqual(["issue ", "#42"]);
    for (const span of linked) {
      expect(span.href).toBe("https://example.com/issues/42");
    }
    expect(lines[0]?.spans[0]?.href).toBeUndefined();
  });

  it("links bare URLs", () => {
    const spans = annotationSvgLines("docs at https://example.com/a")[0]?.spans;
    const link = spans?.find((s) => s.link === true);
    expect(link?.href).toBe("https://example.com/a");
  });

  it("keeps unsafe link targets inert", () => {
    const spans = annotationSvgLines("[click](javascript:alert(1))")[0]?.spans;
    const link = spans?.find((s) => s.text === "click");
    expect(link?.link).toBe(true);
    expect(link?.href).toBeUndefined();
  });

  it("only lets absolute http(s) and mailto targets through", () => {
    expect(safeLinkHref("https://x.dev/p?q=1")).toBe("https://x.dev/p?q=1");
    expect(safeLinkHref("http://x.dev")).toBe("http://x.dev");
    expect(safeLinkHref("mailto:ops@x.dev")).toBe("mailto:ops@x.dev");
    expect(safeLinkHref(" JavaScript:alert(1)")).toBeUndefined();
    expect(safeLinkHref("data:text/html,hi")).toBeUndefined();
    expect(safeLinkHref("/relative/path")).toBeUndefined();
    expect(safeLinkHref("#anchor")).toBeUndefined();
    expect(safeLinkHref(undefined)).toBeUndefined();
  });

  it("renders headings with size + bold", () => {
    const lines = annotationSvgLines("# Title");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.bold).toBe(true);
    expect(lines[0]?.size).toBeGreaterThan(1);
    expect(texts(lines)).toEqual(["Title"]);
  });

  it("renders bullet and ordered lists with prefixes", () => {
    // marked needs blank handling: "- a\n- b" lexes as one list block.
    expect(texts(annotationSvgLines("- a\n- b"))).toEqual(["• a", "• b"]);
    expect(texts(annotationSvgLines("1. one\n2. two"))).toEqual([
      "1. one",
      "2. two",
    ]);
  });

  it("renders blockquote and fenced code", () => {
    const quote = annotationSvgLines("> hello");
    expect(texts(quote)[0]).toContain("hello");
    expect(quote[0]?.quote).toBe(true);

    const code = annotationSvgLines("```js\nlet x = 1\n```");
    expect(code.some((l) => l.codeBlock)).toBe(true);
    expect(texts(code).join("\n")).toContain("let x = 1");
  });

  it("degrades tables/images/html to plain text without throwing", () => {
    expect(() =>
      annotationSvgLines(
        "| a | b |\n|---|---|\n| 1 | 2 |\n\n![alt](u)\n\n<div>hi</div>",
      ),
    ).not.toThrow();
    expect(
      texts(annotationSvgLines("| a | b |\n|---|---|\n| 1 | 2 |")).join("\n"),
    ).toContain("a | b");
  });

  it("requires a blank line for a new paragraph (standard markdown)", () => {
    expect(texts(annotationSvgLines("line1\nline2")).join("\n")).toBe(
      "line1\nline2",
    );
    // Blank line lexes as paragraph/space/paragraph → separator row kept
    // for vertical rhythm (same as the legacy plain-text renderer).
    expect(texts(annotationSvgLines("para one\n\npara two"))).toEqual([
      "para one",
      "",
      "para two",
    ]);
  });

  // The lexer's token stream differs between marked majors (blank-line `space`
  // tokens, `checkbox` and `def` tokens, HTML-escaped text), so the rendered
  // lines are pinned here rather than the tokens.
  it("puts no blank row between a heading and the block after it", () => {
    expect(texts(annotationSvgLines("# Title\n\nbody"))).toEqual([
      "Title",
      "body",
    ]);
    expect(texts(annotationSvgLines("# A\n\n## B\n\nbody"))).toEqual([
      "A",
      "B",
      "body",
    ]);
    expect(texts(annotationSvgLines("Setext\n======\n\nbody"))).toEqual([
      "Setext",
      "body",
    ]);
  });

  it("renders task-list items on one line, without the checkbox", () => {
    expect(
      texts(annotationSvgLines("- [ ] todo\n- [x] done\n- plain")),
    ).toEqual(["• todo", "• done", "• plain"]);
  });

  it("does not show link/footnote reference definitions as text", () => {
    expect(
      texts(annotationSvgLines("see [r]\n\n[r]: https://example.com")),
    ).not.toContain("[r]: https://example.com");
    expect(
      texts(annotationSvgLines("Footnote[^1]\n\n[^1]: note")).join("\n"),
    ).not.toContain("[^1]: note");
  });

  it("keeps & < > quotes as the characters themselves, not HTML entities", () => {
    // Spans are drawn as SVG text nodes, which escape on their own — an
    // entity here would show up literally on the canvas.
    expect(texts(annotationSvgLines(`a & b < c > d "q" 'e'`))).toEqual([
      `a & b < c > d "q" 'e'`,
    ]);
  });

  it("shows raw HTML as plain text on its own row", () => {
    const rows = texts(annotationSvgLines("<div>hi</div>\n\nafter"));
    expect(rows[0]).toBe("<div>hi</div>");
    expect(rows.at(-1)).toBe("after");
  });

  it("never throws on hostile input", () => {
    expect(() =>
      annotationSvgLines("**unclosed\n\n# \n\n- \n\n[bad]("),
    ).not.toThrow();
  });
});
