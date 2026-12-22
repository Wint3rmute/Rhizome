// The rich text editor's two directions: Markdown in, Markdown out.
//
// Text goes in through the app's own renderer (`renderMarkdown`), so a
// document looks in the editor the way its readers see it, and comes out
// through prosemirror-markdown. The stored text is always Markdown.
//
// Loaded on demand by `MarkdownEditor.svelte`: this module pulls in Tiptap.
import { Editor, type Extensions, Mark } from "@tiptap/core";
import {
  DOMParser as SchemaParser,
  Fragment,
  type Node,
} from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { BulletList, OrderedList } from "@tiptap/extension-list";
import { Code } from "@tiptap/extension-code";
import {
  defaultMarkdownSerializer,
  MarkdownSerializer,
  type MarkdownSerializerState,
} from "prosemirror-markdown";
import {
  markdownBlocks,
  renderMarkdown,
  renderMarkdownInline,
} from "../markdownRenderer";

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

/** A line break in the source that readers see as a space: a space here, and
 * a line break again when saved, so editing keeps hard-wrapped text wrapped. */
const SoftBreak = Mark.create({
  name: "softBreak",
  inclusive: false,
  excludes: "",
  parseHTML: () => [{ tag: "span[data-soft-break]" }],
  renderHTML: () => ["span", { "data-soft-break": "" }, 0],
});

const extensions: Extensions = [
  SoftBreak,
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

function isBreak(node: Node): boolean {
  return (
    node.type.name === "hardBreak" ||
    (node.marks.some((mark) => mark.type.name === "softBreak") &&
      /^\s+$/.test(node.text ?? ""))
  );
}

/** Text, escaped where it starts a line and would read as a list or so. */
const text: NodeRule = (state: LinkState, node, parent, index) => {
  const last = index === parent.childCount - 1;
  if (isBreak(node)) {
    if (index > 0 && !last) state.text("\n", false);
    return;
  }
  if (state.inAutolink) {
    state.text(node.text ?? "", false);
    return;
  }
  const starts =
    index === 0
      ? parent.type.name === "paragraph"
      : isBreak(parent.child(index - 1));
  let escaped = state.esc(node.text ?? "", starts);
  if (starts) {
    escaped = escaped.replace(/^(\s*\d+)(?=\)(\s|$))/, "$1\\");
    escaped = escaped.replace(/^=/, "\\=");
  }
  state.text(escaped, false);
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
    text,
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
    softBreak: { open: "", close: "", mixable: true },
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

/** The Markdown a document was loaded from, block by block. */
export interface Source {
  blocks: {
    /** Null when the block is not exactly one node here. */
    node: Node | null;
    raw: string;
    /** The blank lines after it. */
    gap: string;
  }[];
  /** Blank lines before the first block. */
  lead: string;
  crlf: boolean;
}

/**
 * For each of `nodes`, which block of the source it is: the same content, or
 * an edited one in the place of what stands between two that match.
 */
function matchBlocks(
  nodes: readonly Node[],
  { blocks }: Source,
): { index: number; same: boolean }[] {
  const found: { index: number; same: boolean }[] = [];
  let previous = -1;
  for (const node of nodes) {
    // The next block first: two of the same text are then told apart.
    const index = blocks[previous + 1]?.node?.eq(node)
      ? previous + 1
      : blocks.findIndex((block) => block.node?.eq(node));
    found.push({ index, same: index !== -1 });
    if (index !== -1) previous = index;
  }
  for (let start = 0; start < found.length; start++) {
    if (found[start]?.same) continue;
    let end = start;
    while (end < found.length && !found[end]?.same) end++;
    const before = found[start - 1]?.index ?? -1;
    const after = found[end]?.index ?? blocks.length;
    if (after - before - 1 === end - start) {
      for (let at = start; at < end; at++) {
        found[at] = { index: before + 1 + at - start, same: false };
      }
    }
    start = end;
  }
  return found;
}

/**
 * The document as Markdown. Blocks that still say what they said in `source`
 * keep its exact text, so an edit changes the edited paragraph and not the
 * whole file.
 */
export function toMarkdown(doc: Node, source?: Source): string {
  const plain = serializer.serialize(doc).trim();
  if (!source || source.blocks.length === 0 || plain === "") return plain;
  const nodes: Node[] = [];
  doc.forEach((node) => {
    if (!node.isTextblock || node.childCount > 0) nodes.push(node);
  });
  const found = matchBlocks(nodes, source);
  const texts = nodes.map((node, at) => {
    const { index, same } = found[at] ?? { index: -1, same: false };
    return same
      ? (source.blocks[index]?.raw ?? "")
      : serializer.serialize(doc.copy(Fragment.from(node))).trim();
  });
  const join = (keepGaps: boolean) =>
    texts
      .map((block, at) => {
        if (at === texts.length - 1) return block;
        const index = found[at]?.index ?? -1;
        const kept =
          keepGaps && index !== -1 && found[at + 1]?.index === index + 1;
        return block + (kept ? (source.blocks[index]?.gap ?? "") : "\n\n");
      })
      .join("");
  // Text kept from the source may read differently next to a changed block.
  const wanted = visible(plain);
  const body =
    [join(true), join(false)].find((text) => visible(text) === wanted) ?? plain;
  const saved = source.lead + body + (source.blocks.at(-1)?.gap ?? "");
  return source.crlf ? saved.replace(/\n/g, "\r\n") : saved;
}

const INLINE = "a, code, del, em, span, strong";

/** Whether `node` is running text, or an element inside it. */
function isInline(node: ChildNode | null): boolean {
  return node instanceof Element ? node.matches(INLINE) : node !== null;
}

/** Marks the line breaks inside running text; see `SoftBreak`. */
function markSoftBreaks(body: HTMLElement): void {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    if (!text.data.includes("\n") || text.parentElement?.closest("pre")) {
      continue;
    }
    const lines = text.data.split(/[ \t]*\n[ \t]*/);
    const opens = !isInline(text.previousSibling);
    const closes = !isInline(text.nextSibling);
    text.replaceWith(
      ...lines.flatMap((line, at) => {
        if (at === 0) return [line];
        // At either end it only separates tags, not words.
        const edge =
          (opens && at === 1 && lines[0] === "") ||
          (closes && at === lines.length - 1 && line === "");
        if (edge) return ["\n", line];
        const soft = document.createElement("span");
        soft.dataset.softBreak = "";
        soft.textContent = " ";
        return [soft, line];
      }),
    );
  }
}

/** The editor's nodes for what `markdown` renders to. */
function parse(editor: Editor, markdown: string): Node[] {
  const { body } = new DOMParser().parseFromString(
    renderMarkdown(markdown),
    "text/html",
  );
  // Marked ends a code block's text with the newline before its closing fence.
  for (const code of body.querySelectorAll("pre > code")) {
    code.textContent = code.textContent.replace(/\n$/, "");
  }
  markSoftBreaks(body);
  const nodes: Node[] = [];
  SchemaParser.fromSchema(editor.schema)
    .parse(body)
    .forEach((node) => nodes.push(node));
  return nodes;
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

/** Loads a text in place of the current one, with nothing to undo. Returns
 * what `toMarkdown` needs to keep the parts nobody edits. */
export function setMarkdown(editor: Editor, markdown: string): Source {
  const { lead, blocks } = markdownBlocks(markdown);
  const parsed = blocks.map((block) => ({
    ...block,
    nodes: parse(editor, block.raw),
  }));
  // Filled, because an empty document still holds an empty paragraph.
  const content = editor.schema.topNodeType.createAndFill(
    null,
    parsed.flatMap(({ nodes }) => nodes),
  );
  editor
    .chain()
    .setContent(content?.toJSON() as object, { emitUpdate: false })
    .setTextSelection(Number.MAX_SAFE_INTEGER)
    .run();
  const { doc, selection, plugins } = editor.state;
  editor.view.updateState(EditorState.create({ doc, selection, plugins }));
  return {
    lead,
    blocks: parsed.map(({ raw, gap, nodes }) => ({
      node: nodes.length === 1 ? (nodes[0] ?? null) : null,
      raw,
      gap,
    })),
    crlf: markdown.includes("\r\n"),
  };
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
