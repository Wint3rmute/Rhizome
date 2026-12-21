// The rich text editor's two directions: Markdown in, Markdown out.
//
// Text goes in through the app's own renderer (`renderMarkdown`), so a
// document looks in the editor the way its readers see it, and comes out
// through prosemirror-markdown. The stored text is always Markdown.
//
// Loaded on demand by `MarkdownEditor.svelte`: this module pulls in Tiptap.
import { Editor, type Extensions, type JSONContent } from "@tiptap/core";
import { DOMParser as SchemaParser, type Node } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { BulletList, OrderedList } from "@tiptap/extension-list";
import { Code } from "@tiptap/extension-code";
import {
  defaultMarkdownSerializer,
  MarkdownSerializer,
  type MarkdownSerializerState,
} from "prosemirror-markdown";
import { renderMarkdown, renderMarkdownInline } from "../markdownRenderer";

/** Whether a list's items sit on adjacent lines, kept so saving a loose list
 * does not tighten it. Marked wraps the items of a loose list in `<p>`. */
const tight = {
  tight: {
    default: true,
    rendered: false,
    parseHTML: (list: HTMLElement) =>
      list.querySelector(":scope > li > p") === null,
  },
};

const extensions: Extensions = [
  StarterKit.configure({
    // Markdown has no underline.
    underline: false,
    bulletList: false,
    orderedList: false,
    code: false,
    link: { openOnClick: false },
  }),
  BulletList.extend({ addAttributes: () => tight }),
  OrderedList.extend({
    addAttributes() {
      return { ...this.parent?.(), ...tight };
    },
  }),
  // Code may carry other marks (**`bold code`**), and is always the innermost:
  // Markdown inside backticks is literal.
  Code.extend({ excludes: "", priority: 10 }),
];

const { nodes, marks } = defaultMarkdownSerializer;

/** `node` serialized by prosemirror-markdown's own rule for `rule`. */
type NodeRule = (typeof nodes)[string];
function rule(name: string): NodeRule {
  const found = nodes[name];
  if (!found) throw new Error(`no Markdown rule for ${name}`);
  return found;
}
function markRule(name: string): (typeof marks)[string] {
  const found = marks[name];
  if (!found) throw new Error(`no Markdown rule for ${name}`);
  return found;
}

/** Whether `text` alone already renders as a link to `href`: a bare URL. */
function isBareLink(text: string, href: string): boolean {
  const html = new DOMParser().parseFromString(
    renderMarkdownInline(text),
    "text/html",
  ).body;
  const link = html.firstChild;
  return (
    html.childNodes.length === 1 &&
    link instanceof HTMLAnchorElement &&
    link.textContent === text &&
    link.getAttribute("href") === href
  );
}

/** The flag prosemirror-markdown's own text rule reads to leave a URL
 * unescaped; its types leave it out. */
type LinkState = MarkdownSerializerState & {
  inAutolink?: boolean | undefined;
};

const link = markRule("link");
const serializer = new MarkdownSerializer(
  {
    paragraph: rule("paragraph"),
    heading: rule("heading"),
    blockquote: rule("blockquote"),
    horizontalRule: rule("horizontal_rule"),
    hardBreak: rule("hard_break"),
    listItem: rule("list_item"),
    text: rule("text"),
    bulletList(state, node) {
      state.renderList(node, "  ", () => "- ");
    },
    orderedList(state, node) {
      const first = (node.attrs.start as number | null) ?? 1;
      const width = String(first + node.childCount - 1).length + 2;
      state.renderList(node, " ".repeat(width), (index) =>
        `${String(first + index)}. `.padEnd(width),
      );
    },
    codeBlock(state, node) {
      const runs = node.textContent.match(/`{3,}/g) ?? [];
      const fence = "`".repeat(
        Math.max(3, ...runs.map((run) => run.length + 1)),
      );
      state.write(`${fence}${(node.attrs.language as string | null) ?? ""}\n`);
      state.text(node.textContent, false);
      state.write("\n");
      state.write(fence);
      state.closeBlock(node);
    },
  },
  {
    bold: markRule("strong"),
    italic: markRule("em"),
    strike: {
      open: "~~",
      close: "~~",
      mixable: true,
      expelEnclosingWhitespace: true,
    },
    code: markRule("code"),
    // A bare URL stays bare: no brackets, and nothing in it escaped.
    link: {
      ...link,
      open(state: LinkState, mark, parent, index) {
        const content = parent.child(index);
        const next =
          index + 1 < parent.childCount ? parent.child(index + 1) : null;
        state.inAutolink =
          !mark.attrs.title &&
          content.marks.length === 1 &&
          (next === null || !mark.isInSet(next.marks)) &&
          isBareLink(content.text ?? "", String(mark.attrs.href));
        return state.inAutolink ? "" : "[";
      },
      close(state: LinkState, mark, parent, index) {
        if (state.inAutolink) {
          state.inAutolink = undefined;
          return "";
        }
        return typeof link.close === "string"
          ? link.close
          : link.close(state, mark, parent, index);
      },
    },
  },
  { hardBreakNodeName: "hardBreak" },
);

/** The document as Markdown. */
export function toMarkdown(doc: Node): string {
  return serializer.serialize(doc).trim();
}

/** What `markdown` renders to, as editor content. */
export function toContent(editor: Editor, markdown: string): JSONContent {
  const { body } = new DOMParser().parseFromString(
    renderMarkdown(markdown),
    "text/html",
  );
  // Marked ends a code block's text with the newline before its closing fence.
  for (const code of body.querySelectorAll("pre > code")) {
    code.textContent = code.textContent.replace(/\n$/, "");
  }
  return SchemaParser.fromSchema(editor.schema)
    .parse(body)
    .toJSON() as JSONContent;
}

/** An editor on `element` (none: off screen) with the caret at the end. */
export function createEditor(
  markdown: string,
  options: Partial<ConstructorParameters<typeof Editor>[0]> = {},
): Editor {
  const editor = new Editor({ element: null, ...options, extensions });
  setMarkdown(editor, markdown);
  return editor;
}

/** Replaces the whole text, as a load rather than an edit. */
export function setMarkdown(editor: Editor, markdown: string): void {
  editor
    .chain()
    .setMeta("addToHistory", false)
    .setContent(toContent(editor, markdown), { emitUpdate: false })
    .setTextSelection(Number.MAX_SAFE_INTEGER)
    .run();
}

/** `html` with the differences a reader cannot see taken out. */
function visible(markdown: string): string {
  return renderMarkdown(markdown).replace(/\s+/g, " ").trim();
}

/**
 * Whether the rich editor can hold `markdown`: saving it back must not change
 * what readers see (a table or an image would be dropped), nor rewrite
 * reference-style links and footnotes, whose definitions it does not keep.
 */
export function canEditRich(markdown: string): boolean {
  if (/^ {0,3}\[[^\]]+\]:/m.test(markdown)) return false;
  const editor = createEditor(markdown);
  const saved = toMarkdown(editor.state.doc);
  editor.destroy();
  return visible(saved) === visible(markdown);
}
