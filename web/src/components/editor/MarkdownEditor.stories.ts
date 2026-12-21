import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { loadRichEditor } from "./loadRichEditor";
import MarkdownEditor from "./MarkdownEditor.svelte";
import { setEditorMode } from "./editorMode";
import { canEditRich, createEditor, toMarkdown } from "./richMarkdown";

// The text box for Markdown: formatted text by default, its source for those
// who prefer it. The value is Markdown in both.
const SAMPLE = [
  "The battery holds **5000 mAh**, enough for *20 minutes* of flight.",
  "",
  "- Measure it on the bench",
  "- Then repeat `hover-test` outside",
  "",
  "> Weight is the open question.",
].join("\n");

const TABLE = "| Part | Mass |\n| --- | --- |\n| Battery | 420 g |";
const PEOPLE = ["@grace", "@crew_a"];

const meta = {
  title: "Components/MarkdownEditor",
  component: MarkdownEditor,
  // The look is captured in ThreadsPanel's open thread.
  tags: ["no-vrt"],
  args: {
    value: "",
    label: "Text",
    placeholder: "Write something…",
    oninput: fn(),
    completion: {
      label: "People",
      match(before: string) {
        const query = /(?:^|\s)@([a-z_]*)$/.exec(before)?.[1];
        return query === undefined
          ? null
          : { query, start: before.length - query.length - 1 };
      },
      search: (query: string) =>
        Promise.resolve(
          PEOPLE.filter((name) => name.startsWith(`@${query}`)).map(
            (insert) => ({ insert }),
          ),
        ),
    },
  },
  beforeEach: async () => {
    setEditorMode("rich");
    await loadRichEditor();
    return () => {
      setEditorMode("rich");
    };
  },
} satisfies Meta<typeof MarkdownEditor>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Rich: Story = { args: { value: SAMPLE } };

export const Markdown: Story = {
  args: { value: SAMPLE },
  beforeEach: () => {
    setEditorMode("markdown");
  },
};

export const Empty: Story = {};

/** A table has no place in the rich mode, so the text opens as Markdown. */
export const NeedsMarkdown: Story = {
  args: { value: TABLE },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "only Markdown mode can keep",
    );
    await expect(canvas.getByRole("textbox")).toHaveValue(TABLE);
  },
};

/** Formatting typed or clicked comes out as Markdown, also after a switch. */
export const WritesMarkdown: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("textbox", { name: "Text" }));
    await userEvent.click(canvas.getByRole("button", { name: "Bold" }));
    await userEvent.keyboard("Big");
    await userEvent.click(canvas.getByRole("button", { name: "Bold" }));
    await userEvent.keyboard(" battery_pack for #drone");
    await expect(args.oninput).toHaveBeenLastCalledWith(
      "**Big** battery_pack for #drone",
    );

    await userEvent.click(
      canvas.getByRole("button", { name: "Switch to Markdown" }),
    );
    const source = canvas.getByRole("textbox", { name: "Text" });
    await expect(source).toHaveValue("**Big** battery_pack for #drone");
    await expect(source).toHaveFocus();
    await userEvent.type(source, " *now*");
    await userEvent.click(
      canvas.getByRole("button", { name: "Switch to rich text" }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("textbox", { name: "Text" }).querySelector("em"),
      ).toHaveTextContent("now"),
    );
  },
};

/** Completion puts the same plain text in, in either mode. */
export const CompletesNames: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("textbox", { name: "Text" }));
    await userEvent.keyboard("ask @cr");
    await canvas.findByRole("option", { name: "@crew_a" });
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("or @");
    await canvas.findByRole("option", { name: "@grace" });
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("first");
    await expect(args.oninput).toHaveBeenLastCalledWith(
      "ask @crew_a or @grace first",
    );

    await userEvent.click(
      canvas.getByRole("button", { name: "Switch to Markdown" }),
    );
    const source = canvas.getByRole("textbox", { name: "Text" });
    await userEvent.type(source, " @gr");
    await userEvent.click(await canvas.findByRole("option"));
    await expect(source).toHaveValue("ask @crew_a or @grace first @grace ");
  },
};

/** What the rich mode saves for a text nobody edited. */
function resaved(markdown: string): string {
  const editor = createEditor(markdown);
  const saved = toMarkdown(editor.state.doc);
  editor.destroy();
  return saved;
}

/** Everything the rich mode can hold comes back as it was written. */
export const KeepsMarkdown: Story = {
  play: async () => {
    const kept = [
      SAMPLE,
      "See #gps and #v:main, cc @crew_a and @crew-b.",
      "#gps feeds snake_case_name, 2 + 2",
      "https://en.wikipedia.org/wiki/First-person_view_(remote_control) (CC BY-SA)",
      "www.example.com/a_b_c",
      "[docs](https://example.com/a_b) and **`bold code`** and ~~gone~~",
      "# Title\n\nText\n\n### Smaller",
      "1. one\n2. two\n   - nested\n   - more\n3. three",
      "- loose\n\n- list",
      "7. from seven\n8. eight",
      "```rust\nfn main() {}\n\nlet a_b = *c;\n```",
      "line\\\nbreak",
      "above\n\n---\n\nbelow",
      "1 < 2 && a <b>tag</b> stays",
      "",
    ];
    for (const markdown of kept) {
      await expect(resaved(markdown)).toBe(markdown);
      await expect(canEditRich(markdown)).toBe(true);
    }
    const refused = [
      "| a | b |\n| - | - |\n| 1 | 2 |",
      "- [ ] task",
      "![alt](https://example.com/a.png)",
      "note[^1]\n\n[^1]: the footnote",
      "[a][ref]\n\n[ref]: https://example.com",
    ];
    for (const markdown of refused) {
      await expect(canEditRich(markdown), markdown).toBe(false);
    }
  },
};
