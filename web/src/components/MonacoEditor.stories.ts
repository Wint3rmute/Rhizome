import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import * as monaco from "monaco-editor";
import MonacoEditorHost from "./MonacoEditorHost.svelte";

// The one editor the app uses, on every surface that edits text: the Code page
// (HCL, bright panel tone) and the Inventory's documentation tab (Markdown,
// default panel-card tone). It had no stories at all until now, which is why
// its `options` escape hatch had nothing standing behind it — the Inventory is
// the only caller that passes one.

const meta = {
  title: "Components/MonacoEditor",
  component: MonacoEditorHost,
  args: {
    value: "",
    language: "hcl",
  },
} satisfies Meta<typeof MonacoEditorHost>;

export default meta;

type Story = StoryObj<typeof meta>;

const BATTERY_PROSE =
  "# Battery\n\nA single paragraph that is deliberately much longer than this editor is wide, so the only way to read all of it without a horizontal scrollbar is for the line to wrap onto the next one.\n";

/** The label Monaco puts on the hidden textarea it focuses. */
const EDITOR_CONTENT = "Editor content";

/**
 * The rendered editor around `textarea`: its `.monaco-editor` root, its
 * `.view-lines`, and its on-screen text.
 *
 * Text comes off the DOM as a whole, not per line: Monaco splits each line into
 * one span per token and breaks wrapped lines across several `.view-line`
 * elements, so no single element holds the string you want. Hence the `\s` in
 * callers' patterns — Monaco pads wrapped segments with non-breaking spaces.
 */
function rendered(textarea: HTMLElement) {
  const editor = textarea.closest(".monaco-editor");
  if (!editor) throw new Error("the textarea should sit in a .monaco-editor");
  const lines = editor.querySelector(".view-lines");
  if (!lines) throw new Error("Monaco should have rendered .view-lines");
  // No `?? ""`: `textContent` is never null on an element — an empty one is
  // the empty string — so the fallback would be dead code.
  return {
    editor: editor as HTMLElement,
    lines: lines as HTMLElement,
    text: editor.textContent,
  };
}

// Monaco paints its first lines asynchronously — the tokenizer is a lazily
// imported chunk — so an editor can exist, with its input and a `.view-lines`
// node, and still be showing nothing. Every assertion below waits: one that
// does not is satisfied by an editor that never painted, since zero-width
// lines make "does not overflow" true for the wrong reason.
async function waitForRendered(textarea: HTMLElement, text: RegExp) {
  await waitFor(() => {
    // `void`, not `await`: a `waitFor` callback must be synchronous, and
    // Storybook's `expect` is thenable (hence the `await expect(...)` the rest
    // of the suite writes).
    void expect(rendered(textarea).text).toMatch(text);
  });
}

export const Hcl: Story = {
  tags: ["no-vrt"],
  args: {
    value:
      'system "drone" {\n  instance "fc" {\n    source = "flight-controller"\n  }\n}\n',
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const textarea = await canvas.findByLabelText(EDITOR_CONTENT);
    await waitForRendered(textarea, /source\s*=\s*"flight-controller"/);
  },
};

// `options`: the Inventory's documentation editor wraps long lines, because its
// pane is two fifths of a row and Monaco's own markdown configuration sets no
// `wordWrap`. Asserted geometrically rather than by reading the option back:
// wrapped, the rendered lines stay inside the editor's width; unwrapped,
// `.view-lines` is as wide as its longest line.
export const MarkdownWordWrapped: Story = {
  args: {
    language: "markdown",
    value: BATTERY_PROSE,
    options: { wordWrap: "on" },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const textarea = await canvas.findByLabelText(EDITOR_CONTENT);
    await waitForRendered(textarea, /only\s+way\s+to\s+read\s+all/);
    const { editor, lines } = rendered(textarea);
    // Generous slack — this is about "not one long line", not about a pixel.
    await waitFor(() => {
      void expect(lines.scrollWidth).toBeLessThanOrEqual(
        editor.clientWidth + 8,
      );
    });
  },
};

// The counter-case: the same prose in the same box with wrapping off really is
// one long line. Without it the measurement above could be passing because the
// editor is too narrow to overflow anything, rather than because wrapping works.
export const MarkdownUnwrappedOverflows: Story = {
  tags: ["no-vrt"],
  args: {
    language: "markdown",
    value: BATTERY_PROSE,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const textarea = await canvas.findByLabelText(EDITOR_CONTENT);
    await waitForRendered(textarea, /only\s+way\s+to\s+read\s+all/);
    const { editor, lines } = rendered(textarea);
    await waitFor(() => {
      void expect(lines.scrollWidth).toBeGreaterThan(editor.clientWidth);
    });
  },
};

// The text paints before the tokenizer chunk has loaded and before the fence is
// tokenized, which can take longer than the default second on a busy CI runner.
const TOKENIZED = { timeout: 10_000 };

const MARKDOWN_SAMPLE = [
  "# Heading",
  "",
  "Some **bold**, *italic* and `code`.",
  "A [link](https://example.com) in a sentence.",
  "",
  "- a list item",
  "> a quote",
  "",
  "| Pin | Signal |",
  "| --- | ------ |",
  "| 1   | VCC    |",
  "",
  "```",
  "plain fenced code",
  "```",
  "",
].join("\n");

// The theme's Markdown rules, asserted as painted: headings and table headers
// stand out by weight, markup by weight, slant or hue.
export const MarkdownSyntax: Story = {
  // The look is covered by the Inventory's DocumentationEditorOpen screenshot.
  tags: ["no-vrt"],
  args: {
    language: "markdown",
    value: MARKDOWN_SAMPLE,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const textarea = await canvas.findByLabelText(EDITOR_CONTENT);
    // Monaco repaints new token colors on an animation frame, which the
    // Vitest browser can withhold from a busy run for longer than any timeout.
    // Forcing the paint keeps this story about the theme.
    const repaint = setInterval(() => {
      for (const editor of monaco.editor.getEditors()) editor.render(true);
    }, 100);
    try {
      await waitForRendered(textarea, /plain\s+fenced\s+code/);
      const style = (text: RegExp) => {
        const { lines } = rendered(textarea);
        const span = [...lines.querySelectorAll("span > span")].find((node) =>
          text.test(node.textContent),
        );
        if (!span) throw new Error(`no token matching ${String(text)}`);
        return getComputedStyle(span);
      };
      // Compared as one object, so a failure names every token that is off.
      await waitFor(() => {
        const body = style(/Some/);
        const code = style(/`code`/).color;
        void expect({
          body: body.fontWeight,
          heading: style(/Heading/).fontWeight,
          bold: style(/bold/).fontWeight,
          italic: style(/italic/).fontStyle,
          tableHeader: style(/Signal/).fontWeight,
          codeHasHue: code !== body.color,
          linkHasHue: style(/https/).color !== body.color,
          fenceMatchesCode: style(/plain/).color === code,
        }).toEqual({
          body: "400",
          heading: "700",
          bold: "700",
          italic: "italic",
          tableHeader: "700",
          codeHasHue: true,
          linkHasHue: true,
          fenceMatchesCode: true,
        });
      }, TOKENIZED);
    } finally {
      clearInterval(repaint);
    }
  },
};

/** Diagnostics that arrive before the text they are about underline it. */
export const TextAfterMarkers: Story = {
  tags: ["no-vrt"],
  args: {
    incoming: 'project {}\n\ncomponent "battery" {}\n',
    markers: [
      {
        severity: monaco.MarkerSeverity.Warning,
        message: "no ports",
        startLineNumber: 3,
        startColumn: 1,
        endLineNumber: 3,
        endColumn: 23,
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const textarea = await canvas.findByLabelText(EDITOR_CONTENT);
    const editor = monaco.editor
      .getEditors()
      .find((one) => one.getDomNode()?.contains(textarea));
    const underlined = () =>
      editor
        ?.getModel()
        ?.getAllDecorations()
        .filter(({ options }) => options.className?.startsWith("squiggly"))
        .map(({ range }) => [range.startLineNumber, range.endColumn]);
    await userEvent.click(canvas.getByRole("button", { name: "Load" }));
    await waitFor(() => expect(underlined()).toEqual([[3, 23]]));
  },
};
