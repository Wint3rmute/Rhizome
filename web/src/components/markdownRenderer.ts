// A thin wrapper around `marked` configured for rendering user-authored
// Markdown docs in the diagram hover popups.
//
// XSS note: marked does NOT sanitize by default — its `html()` renderer passes
// raw HTML through verbatim, and the rendered output is injected via
// `{@html}` in Markdown.svelte. Docs are user-authored (and rendered with no
// remote content), but we still neutralize raw HTML to text so a doc can't
// execute scripts against `document`. Overriding the `html` renderer to escape
// the source turns `<script>...</script>` into visible text instead of a live
// element.
import { marked, Renderer, type Tokens } from "marked";

// Escapes the five HTML-significant characters so a raw HTML token renders as
// text rather than being injected into the DOM.
function escapeHtml(src: string): string {
  return src
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// marked's own renderer methods. Since marked 16 `Renderer` is generic, so its
// prototype is typed `Renderer<any, any>`; pin it to the string renderer.
const baseRenderer = Renderer.prototype as Renderer;

// Default `<a>` rendering, so href sanitization and title handling stay
// identical to marked's own output.
// `marked.use` invokes the override with `this` set to the live renderer,
// and the default implementation needs `this.parser` to render the link
// text — hence the explicit `this` parameter instead of a detached method.
function renderDefaultLink(this: Renderer, token: Tokens.Link): string {
  return baseRenderer.link.call(this, token);
}

/** Set for the length of one `renderMarkdown` call that asks for it. */
let loadRemoteImages = false;

marked.use({
  renderer: {
    // An image makes the reader's browser fetch a URL the author picked,
    // telling them who read the text and when. Only one carrying its own
    // bytes is drawn; any other is named. The element also keeps the rich
    // editor from taking such text for its plain description.
    image(token: Tokens.Image): string {
      if (loadRemoteImages || token.href.startsWith("data:")) {
        return baseRenderer.image.call(this, token);
      }
      const name = token.text === "" ? "image" : `image: ${token.text}`;
      return `<span class="markdown-image">[${escapeHtml(name)}]</span>`;
    },
    // marked 15+ trims the trailing blank line off a block-level HTML token;
    // keep a newline after it so escaped blocks don't run together.
    html: (token: Tokens.HTML | Tokens.Tag) =>
      escapeHtml(token.text) + (token.block ? "\n" : ""),
    // Open doc links in a new tab: docs render inside the app, and following
    // a link must not navigate the workspace away. `noopener` keeps the new
    // page from reaching back via `window.opener`.
    link(token: Tokens.Link): string {
      return renderDefaultLink
        .call(this, token)
        .replace(/^<a /, '<a target="_blank" rel="noopener" ');
    },
    // Tag inline code spans so the shared `.inline-code` rule (app.css) can
    // style them — the same look the SVG annotation renderer draws.
    codespan(token: Tokens.Codespan): string {
      return baseRenderer.codespan
        .call(this, token)
        .replace(/^<code>/, '<code class="inline-code">');
    },
  },
});

export interface RenderOptions {
  /** Load images from other sites: only for text the server's operator wrote. */
  remoteImages?: boolean;
}

/** Renders Markdown to an HTML string safe for `{@html}` injection. */
export function renderMarkdown(
  md: string,
  { remoteImages = false }: RenderOptions = {},
): string {
  // Parsing is synchronous, so the flag cannot leak into another call.
  loadRemoteImages = remoteImages;
  try {
    return marked.parse(md, { async: false });
  } finally {
    loadRemoteImages = false;
  }
}

/**
 * Renders a single line of Markdown without the block wrapper (`<p>`), for
 * inline slots such as a truncated status-bar row. Same marked instance and
 * the same XSS-neutralising overrides as {@link renderMarkdown}.
 */
export function renderMarkdownInline(md: string): string {
  return marked.parseInline(md, { async: false });
}

/**
 * Text that inline Markdown shows exactly as written, such as a name someone
 * chose: a backslash goes before every punctuation character.
 */
export function escapeMarkdown(text: string): string {
  return text.replace(/[!-/:-@[-`{-~]/g, "\\$&");
}

/**
 * Renders a compiler message for `{@html}`: text in which only `code` is marked
 * up. A validator's message is whatever its script says, so the rest shows as
 * it is written.
 */
export function renderMessage(text: string): string {
  return escapeHtml(text).replace(
    /`([^`]+)`/g,
    '<code class="inline-code">$1</code>',
  );
}

/**
 * The source of `md` cut into its top-level blocks (paragraphs, lists, …),
 * each with the blank lines after it. Joined again they are `md`, with `\n`
 * for every line ending.
 */
export function markdownBlocks(md: string): {
  lead: string;
  blocks: { raw: string; gap: string }[];
} {
  let lead = "";
  const blocks: { raw: string; gap: string }[] = [];
  for (const token of marked.lexer(md)) {
    const raw = token.type === "space" ? "" : token.raw.replace(/\s+$/, "");
    const gap = token.raw.slice(raw.length);
    const last = blocks.at(-1);
    if (raw !== "") blocks.push({ raw, gap });
    else if (last) last.gap += gap;
    else lead += gap;
  }
  return { lead, blocks };
}

/** The markers a heading, quote, list item or task starts with. */
const BLOCK_PREFIX = /^\s*(?:(?:#{1,6}|>|[-*+]|\d+[.)]|\[[ xX]\])(?:\s+|$))+/;

/**
 * Renders a one-line preview of a Markdown text, such as a comment's excerpt
 * in a list: inline only, and links as their words, since the preview sits
 * inside something that is clicked itself.
 */
export function renderExcerpt(md: string): string {
  // `>` needs no space after it to quote.
  const line = md
    .replace(/^\s*>+/, "")
    .replace(BLOCK_PREFIX, "")
    .trim();
  return renderMarkdownInline(line).replace(/<\/?a(?:\s[^>]*)?>/g, "");
}
