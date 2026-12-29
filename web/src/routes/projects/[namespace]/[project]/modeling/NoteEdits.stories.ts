import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, spyOn, userEvent, waitFor, within } from "storybook/test";
import { EDITOR_MODE_STORAGE_KEY } from "../../../../../components/editor/editorMode";
import { storyProject } from "../../../../../storyProject";
import { storedOnlyHere } from "../../../../../storyStorage";
import { noteHitBox, pinCanvasSize } from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// Notes on the Modeling page: written in the inspector, drawn as formatted
// text at the scale given, and links that open only with Ctrl or Cmd. The
// editor is the Markdown source here; its own stories cover the formatted
// mode.
const TARGET = "https://example.com/issues/42";
const project = storyProject("Note edits", {
  "main.hcl": `component "box" {
  leaf = true
}

system "rig" {
  instance "lamp" { source = "box" }
}
`,
  "views/rig.hcl": `view "rig" {
  system = "rig"
  node "rig/lamp" {
    x = 600
    y = 100
    width = 160
    height = 100
  }
  annotation {
    x    = 100
    y    = 400
    text = "Tracked in [issue #42](${TARGET})"
  }
}
`,
});

const meta = {
  title: "Pages/Diagrams/Note Edits",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: project.id },
  beforeEach: () => storedOnlyHere(EDITOR_MODE_STORAGE_KEY, "markdown"),
  loaders: [() => project.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  return {
    page,
    user,
    editor: () =>
      page.getByRole<HTMLTextAreaElement>("textbox", { name: "Note text" }),
    /** The run of a note's text on the canvas that reads `text`. */
    words: (text: string) =>
      page.queryAllByText(text, { selector: "tspan" }).at(0) ?? null,
    /** Every note's text on the canvas, each in one line. */
    notes: () =>
      [...canvasElement.querySelectorAll('[data-testid="diagram-canvas"] text')]
        .filter((text) => text.querySelector("tspan"))
        .map((text) =>
          [...text.querySelectorAll("tspan")]
            .map((run) => run.textContent.trim())
            .filter((run) => run !== "")
            .join(" "),
        ),
    newNote: async () => {
      await user.click(page.getByRole("button", { name: "+ Note" }));
      await waitFor(() =>
        expect(page.getByRole("textbox", { name: "Note text" })).toHaveFocus(),
      );
    },
  };
}

/** What is typed shows formatted at once; Tab and Escape leave the text. */
export const Markdown: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, editor, words, notes, newNote } =
      await open(canvasElement);
    await newNote();
    await expect(page.getByTestId("annotation-inspector")).toBeVisible();
    await waitFor(() => expect(words("New note")).not.toBeNull());

    await user.clear(editor());
    await user.type(editor(), "# Ingest path\nCarries **raw** events");
    await waitFor(() =>
      expect(notes()).toContain("Ingest path Carries raw events"),
    );
    await user.tab();
    await expect(editor()).not.toHaveFocus();
    await expect(page.getByTestId("annotation-inspector")).toBeVisible();
    // Leaving the text writes it to the view.
    await project.saves(/Carries \*\*raw\*\* events/, "views/rig.hcl");
    await expect(words("raw")).toHaveAttribute("font-weight", "bold");

    await newNote();
    await user.clear(editor());
    await user.type(editor(), "- fast\nslow");
    await user.keyboard("{Escape}");
    await expect(editor()).not.toHaveFocus();
    await waitFor(() =>
      expect(notes().some((n) => /^\W*fast slow$/.test(n))).toBe(true),
    );
    await expect(notes().some((n) => n.includes("- fast"))).toBe(false);

    // A click on the first note brings its text back to the inspector.
    const raw = words("raw");
    if (!raw) throw new Error("the first note is gone");
    await user.click(noteHitBox(raw));
    await waitFor(() =>
      expect(editor()).toHaveValue("# Ingest path\nCarries **raw** events"),
    );
  },
};

/** A double click on a note goes to its text in the inspector, and opens no
 * editor on the canvas. */
export const DoubleClick: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, editor, words, newNote } = await open(canvasElement);
    await newNote();
    await user.tab();
    await expect(editor()).not.toHaveFocus();
    const note = await waitFor(() => {
      const found = words("New note");
      if (!found) throw new Error("no new note");
      return found;
    });
    await user.dblClick(noteHitBox(note));
    await waitFor(() => expect(editor()).toHaveFocus());
    await expect(page.queryByTestId("annotation-editor")).toBeNull();
  },
};

/** The scale field resizes the note as it is typed, rounds to two places and
 * keeps between 0.5 and 100. */
export const Scale: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, words, newNote } = await open(canvasElement);
    await newNote();
    const field = page.getByTestId<HTMLInputElement>("annotation-scale-input");
    await expect(field).toHaveValue(1);
    const scaled = (scale: number) =>
      waitFor(() =>
        expect(
          words("New note")?.closest("g[transform]")?.getAttribute("transform"),
        ).toMatch(new RegExp(` scale\\(${String(scale)}\\)$`)),
      );
    const enter = async (text: string) => {
      await user.clear(field);
      if (text !== "") await user.type(field, text);
    };
    await scaled(1);
    await enter("2");
    await scaled(2);
    await user.tab();
    await expect(field).toHaveValue(2);
    await enter("1.237");
    await user.tab();
    await expect(field).toHaveValue(1.24);
    await enter("0.1");
    await user.tab();
    await expect(field).toHaveValue(0.5);
    await scaled(0.5);
    await enter("");
    await user.tab();
    await expect(field).toHaveValue(0.5);
    await scaled(0.5);
    await enter("250");
    await scaled(100);
    await user.tab();
    await expect(field).toHaveValue(100);
  },
};

/** A plain click on a link selects its note; Ctrl+click opens the link. */
export const Links: Story = {
  play: async ({ canvasElement }) => {
    const { page, user } = await open(canvasElement);
    const opens = spyOn(window, "open").mockImplementation(() => null);
    const link = await page.findByTestId("annotation-link");
    await expect(link).toHaveAttribute("href", TARGET);
    // Read once the click has gone through the page, whose handlers are on
    // its root: whether the page kept the browser from following the link.
    const clicks: MouseEvent[] = [];
    const heard = (event: MouseEvent) => clicks.push(event);
    window.addEventListener("click", heard, { capture: true });
    try {
      await user.click(link);
      await waitFor(() =>
        expect(page.getByTestId("annotation-inspector")).toBeVisible(),
      );
      await expect(clicks.map((click) => click.defaultPrevented)).toEqual([
        true,
      ]);
      await expect(opens).not.toHaveBeenCalled();
      await user.keyboard("{Control>}");
      await user.click(link);
      await user.keyboard("{/Control}");
      await expect(opens).toHaveBeenCalledWith(
        TARGET,
        "_blank",
        "noopener,noreferrer",
      );
    } finally {
      window.removeEventListener("click", heard, { capture: true });
      opens.mockRestore();
    }
  },
};
