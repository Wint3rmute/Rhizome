import { describe, expect, it } from "vitest";
import {
  escapeMarkdown,
  renderMarkdown,
  renderMarkdownInline,
  renderExcerpt,
  renderMessage,
} from "./markdownRenderer";

describe("renderExcerpt", () => {
  it("renders inline Markdown of one line", () => {
    expect(renderExcerpt("**Too** _heavy_ `esc`")).toBe(
      '<strong>Too</strong> <em>heavy</em> <code class="inline-code">esc</code>',
    );
  });

  it("drops the markers a block starts with", () => {
    expect(renderExcerpt("## Mass budget")).toBe("Mass budget");
    expect(renderExcerpt("> - [ ] check it")).toBe("check it");
    expect(renderExcerpt("1. first")).toBe("first");
    expect(renderExcerpt("-5 degrees")).toBe("-5 degrees");
  });

  it("keeps a link's words but not the link, and escapes HTML", () => {
    expect(renderExcerpt("see [the spec](https://a.example) <b>")).toBe(
      "see the spec &lt;b&gt;",
    );
  });
});

describe("renderMarkdown", () => {
  it("renders headings", () => {
    const html = renderMarkdown("# Title\n\n## Subtitle");
    expect(html).toContain("<h1");
    expect(html).toContain("Title");
    expect(html).toContain("<h2");
    expect(html).toContain("Subtitle");
  });

  it("renders paragraphs and emphasis", () => {
    const html = renderMarkdown("Hello **bold** and *italic*.");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
  });

  it("renders inline code and fenced code blocks", () => {
    const html = renderMarkdown("Use `code` here.\n\n```\nconst x = 1;\n```");
    expect(html).toContain('<code class="inline-code">code</code>');
    expect(html).toContain("<pre>");
    expect(html).toContain("const x = 1;");
  });

  it("renders unordered lists", () => {
    const html = renderMarkdown("- one\n- two\n- three");
    expect(html).toContain("<ul>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain("<li>three</li>");
  });

  it("renders links", () => {
    const html = renderMarkdown("[rhizome](https://example.com)");
    expect(html).toContain(
      '<a target="_blank" rel="noopener" href="https://example.com">rhizome</a>',
    );
  });

  it("opens links in a new tab", () => {
    const html = renderMarkdown("[rhizome](https://example.com)");
    const link = /<a [^>]*>rhizome<\/a>/.exec(html)?.[0] ?? "";
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener"');
  });

  it("opens autolinks in a new tab", () => {
    const html = renderMarkdown("<https://example.com>");
    expect(html).toContain('target="_blank"');
  });

  it("keeps link titles when opening in a new tab", () => {
    const html = renderMarkdown('[rhizome](https://example.com "home")');
    expect(html).toContain('title="home"');
    expect(html).toContain('target="_blank"');
  });

  it("escapes raw HTML instead of injecting it", () => {
    const html = renderMarkdown("<script>alert('x')</script>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("escapes HTML inside otherwise-valid markdown", () => {
    const html = renderMarkdown("Hello <img src=x onerror=alert(1)> world");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("diagnostic messages", () => {
  it("renders backticked entity names as monospace code", () => {
    const html = renderMarkdown(
      "connection `uart-link` references undefined component `gps`",
    );
    expect(html).toContain('<code class="inline-code">uart-link</code>');
    expect(html).toContain('<code class="inline-code">gps</code>');
    expect(html).not.toContain("`");
  });

  it("keeps single-quoted keywords as plain text", () => {
    const html = renderMarkdown(
      "connection `c` has 'from' and 'to' pointing to the same component",
    );
    expect(html).toContain("&#39;from&#39; and &#39;to&#39;");
    expect(html).not.toContain('<code class="inline-code">from</code>');
  });

  it("escapes HTML-looking entity names inside code spans", () => {
    const html = renderMarkdown(
      "component `<img src=x onerror=alert(1)>` is missing a full_name",
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("keeps escaped HTML blocks on separate lines", () => {
    // marked 15+ trims the trailing blank line off a block-level HTML token;
    // the escaped text of two blocks must still not run together.
    const html = renderMarkdown("<div>one</div>\n\n<div>two</div>");
    expect(html).toContain("&lt;/div&gt;\n");
    expect(html).not.toContain("&lt;/div&gt;&lt;div&gt;");
  });

  it("never turns numeric entities into live markup", () => {
    const html = renderMarkdown(
      "&#60;script&#62;alert(1)&#60;/script&#62; and &#x3C;img src=x onerror=alert(1)&#x3E;",
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
  });

  it("keeps quotes in link targets from breaking out of the attribute", () => {
    const html = renderMarkdown('<https://e.com/"onmouseover="alert(1)>');
    expect(html).not.toContain('"onmouseover="');
  });

  it("renders inline markdown without a block wrapper", () => {
    const html = renderMarkdownInline("port `tx` is not referenced");
    expect(html).toBe(
      'port <code class="inline-code">tx</code> is not referenced',
    );
  });
});

describe("renderMessage", () => {
  it("marks up code", () => {
    expect(renderMessage("port `tx` of `esc` is not referenced")).toBe(
      'port <code class="inline-code">tx</code> of <code class="inline-code">esc</code> is not referenced',
    );
  });

  // A validator's warning says what its script says.
  it("shows everything else as it is written", () => {
    for (const text of [
      "2*a*b",
      "[open](javascript:alert(1))",
      "![x](https://tracker.example/pixel.png)",
      "https://example.com",
      "a ` b",
    ])
      expect(renderMessage(text)).toBe(text);
    expect(renderMessage("<img src=x> `<b>`")).toBe(
      '&lt;img src=x&gt; <code class="inline-code">&lt;b&gt;</code>',
    );
  });
});

// Flow descriptions, component docs and comments are written by other people:
// reading one must not make the browser fetch a URL its author picked.
describe("renderMarkdown and remote images", () => {
  it("shows a remote image's description instead of loading it", () => {
    for (const source of [
      "![tracker](https://tracker.example/pixel.png)",
      "![tracker](//tracker.example/pixel.png)",
      "![tracker][ref]\n\n[ref]: https://tracker.example/pixel.png",
      "[![tracker](https://tracker.example/pixel.png)](https://example.com)",
    ]) {
      const html = renderMarkdown(source);
      expect(html, source).not.toContain("<img");
      expect(html, source).not.toContain("tracker.example/pixel");
      // One line cannot define a reference, but must not draw the image either.
      expect(renderMarkdownInline(source), source).not.toContain("<img");
      expect(renderMarkdown(source), source).toContain("[image: tracker]");
    }
  });

  it("escapes the description", () => {
    const html = renderMarkdown("![<img src=x>](https://a.example/b.png)");
    expect(html).not.toContain("<img");
  });

  it("keeps an image that carries its own bytes", () => {
    expect(renderMarkdown("![dot](data:image/gif;base64,R0lGOD)")).toContain(
      '<img src="data:image/gif;base64,R0lGOD"',
    );
  });

  it("loads images for text the server's operator wrote", () => {
    expect(
      renderMarkdown("![logo](https://example.com/logo.png)", {
        remoteImages: true,
      }),
    ).toContain("<img");
  });
});

describe("escapeMarkdown", () => {
  it.each([
    "Ada via claude-code",
    "_ada_ *b* `c` \\ ~~d~~",
    "[click](https://example.com)",
    "https://example.com",
    "mail@example.com",
    "1. a",
  ])("shows %s as written", (name) => {
    expect(renderMarkdownInline(escapeMarkdown(name))).toBe(name);
  });

  it("leaves HTML as text", () => {
    expect(renderMarkdownInline(escapeMarkdown("<b>&amp;"))).toBe(
      "&lt;b&gt;&amp;amp;",
    );
  });
});
