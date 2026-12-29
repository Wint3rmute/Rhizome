import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import type { Completion } from "./completion";
import { loadRichEditor } from "./loadRichEditor";
import MarkdownEditor from "./MarkdownEditor.svelte";
import { setEditorMode } from "./editorMode";
import {
  canEditRich,
  createEditor,
  setMarkdown,
  toMarkdown,
} from "./richMarkdown";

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

const COMPLETION: Completion = {
  label: "People",
  match(before: string) {
    const query = /(?:^|\s)@([a-z_]*)$/.exec(before)?.[1];
    return query === undefined
      ? null
      : { query, start: before.length - query.length - 1 };
  },
  search: (query: string) =>
    Promise.resolve(
      PEOPLE.filter((name) => name.startsWith(`@${query}`)).map((insert) => ({
        insert,
      })),
    ),
};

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
    completion: COMPLETION,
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

/** Dragging the box's corner sizes it in either mode, and in the other too. */
export const Resizes: Story = {
  args: { value: SAMPLE },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Past the height the box stops growing at by itself.
    for (const [height, next] of [
      ["500px", "Markdown"],
      ["450px", "rich text"],
    ] as const) {
      const box = canvas.getByRole("textbox", { name: "Text" });
      const { right, bottom } = box.getBoundingClientRect();
      const press = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        clientX: right - 5,
        clientY: bottom - 5,
      });
      // The browser does the rest, unless the press is cancelled.
      await expect(box.dispatchEvent(press)).toBe(true);
      await expect(box).toHaveStyle({ resize: "vertical" });
      box.style.height = height;
      await userEvent.click(
        canvas.getByRole("button", { name: `Switch to ${next}` }),
      );
      await waitFor(async () => {
        const other = canvas.getByRole("textbox", { name: "Text" });
        await expect(other).not.toBe(box);
        await expect(other).toHaveStyle({ height });
      });
    }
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

/** Escape closes only the list of names, in either mode: the key goes no
 * further, so a popup around the box stays open. A click on a name leaves
 * the caret in the box. */
export const EscapeClosesOnlyTheList: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const escapes: boolean[] = [];
    const seen = (event: KeyboardEvent) => {
      if (event.key === "Escape") escapes.push(event.defaultPrevented);
    };
    window.addEventListener("keydown", seen);
    try {
      for (const mode of ["rich", "markdown"]) {
        if (mode === "markdown")
          await userEvent.click(
            canvas.getByRole("button", { name: "Switch to Markdown" }),
          );
        const box = canvas.getByRole("textbox", { name: "Text" });
        await userEvent.click(box);
        await userEvent.keyboard(" @gr");
        await userEvent.click(
          await canvas.findByRole("option", { name: "@grace" }),
        );
        await expect(
          canvas.getByRole("textbox", { name: "Text" }),
        ).toHaveFocus();

        await userEvent.keyboard(" @gr");
        await canvas.findByRole("option", { name: "@grace" });
        await userEvent.keyboard("{Escape}");
        await expect(canvas.queryByRole("option")).toBeNull();
        await userEvent.keyboard("a");
        await canvas.findByRole("option", { name: "@grace" });
        await userEvent.keyboard("{Enter}");
      }
    } finally {
      window.removeEventListener("keydown", seen);
    }
    await expect(escapes).toEqual([true, true]);
    await expect(args.oninput).toHaveBeenLastCalledWith(
      "@grace  @grace @grace  @grace ",
    );
  },
};

/** Suggestions for what was typed before are gone while new ones load. */
export const DropsOldSuggestions: Story = {
  args: {
    completion: {
      ...COMPLETION,
      // Only the first letter is ever answered.
      search: (query: string) =>
        query.length > 1 ? new Promise(() => {}) : COMPLETION.search(query),
    },
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("textbox", { name: "Text" }));
    await userEvent.keyboard("@g");
    await canvas.findByRole("option", { name: "@grace" });
    await userEvent.keyboard("u{Enter}");
    await expect(canvas.queryByRole("option")).toBeNull();
    await expect(args.oninput).not.toHaveBeenCalledWith(
      expect.stringContaining("grace"),
    );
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
      "one\ntwo *three\nfour*\n*five*\nsix",
      "- an item\n  on two lines\n  - nested\n\n> quoted\n> twice",
      "1\\) not a list\n\\- nor this\n\\=== nor a title",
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

const DOC = [
  "Battery",
  "=======",
  "",
  "The pack holds __5000 mAh__,",
  "enough for *20 minutes*.",
  "",
  "",
  "* star one",
  "* star two",
  "",
  "## Limits",
  "Keep it above 3.3 V,",
  "and below 60 °C.",
  "",
  "***",
  "",
  "Last words.",
  "",
].join("\n");

/** `markdown` after `from` was replaced by `to` in the rich mode. */
function replaced(markdown: string, from: string, to: string): string {
  const editor = createEditor("");
  const source = setMarkdown(editor, markdown);
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    const found = node.text?.indexOf(from) ?? -1;
    if (at === -1 && found !== -1) at = pos + found;
  });
  editor.view.dispatch(editor.state.tr.insertText(to, at, at + from.length));
  const saved = toMarkdown(editor.state.doc, source);
  editor.destroy();
  return saved;
}

/** An edit changes its own paragraph, and nothing else in the file. */
export const KeepsTheRest: Story = {
  play: async () => {
    await expect(replaced(DOC, "Last", "Final")).toBe(
      DOC.replace("Last", "Final"),
    );
    // Line breaks inside the edited paragraph stay, and so does the missing
    // blank line above it.
    await expect(replaced(DOC, "3.3", "3.5")).toBe(DOC.replace("3.3", "3.5"));
    await expect(replaced(DOC, "minutes", "min")).toBe(
      DOC.replace("minutes", "min").replace("__5000 mAh__", "**5000 mAh**"),
    );
    const windows = DOC.replaceAll("\n", "\r\n");
    await expect(replaced(windows, "Last", "Final")).toBe(
      windows.replace("Last", "Final"),
    );
  },
};
