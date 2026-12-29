import type { Meta, StoryObj } from "@storybook/svelte";
import { page } from "$app/state";
import * as monaco from "monaco-editor";
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";
import { dialogState } from "../../../../../DialogState.svelte";
import { get_example_projects } from "../../../../../rhizome_wasm_wrapper";
import { storyProject } from "../../../../../storyProject";
import CodePage from "./CodePageHost.svelte";
import { codePanes } from "./panes";

// The Code page with the drone example: its scripts run as they are in the
// editor, by button and by key, what they find leads to its line, and a file
// deleted here is reported where it is still named.
const DRONE = "Code scripts";
const drone = () =>
  storyProject(
    DRONE,
    Object.fromEntries(
      (get_example_projects().find((e) => e.id === "drone")?.files ?? []).map(
        (file) => [file.path, file.content],
      ),
    ),
  );

const broken = storyProject("Code glyphs", {
  // The error is on the system, two lines below where the cursor starts.
  "main.hcl":
    '# Main\n\nsystem "main" {\n  full_name = "Main system"\n  bogus = 1\n}\n',
});

// The page keeps the open file and line in the address: follow each `goto`
// into it, as the router would.
const goto = fn((href: string) => {
  page.url = new URL(href, location.origin);
  return Promise.resolve();
});

const at = (search: string) => ({
  sveltekit_experimental: {
    navigation: { goto },
    state: { page: { url: new URL(`http://localhost/${search}`) } },
  },
});

const meta = {
  title: "Pages/Code/Drone",
  component: CodePage,
  parameters: { layout: "fullscreen", ...at("") },
  args: { projectId: drone().id },
  tags: ["no-vrt"],
  loaders: [
    async () => {
      goto.mockClear();
      codePanes.forget();
      await drone().seed();
    },
  ],
} satisfies Meta<typeof CodePage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Monaco shows spaces as no-break spaces. */
const textOf = (element: Element) =>
  element.textContent.replace(/\u00a0/g, " ");

async function editorIn(canvasElement: HTMLElement, text: RegExp) {
  const textarea =
    await within(canvasElement).findByLabelText("Editor content");
  const editor = textarea.closest(".monaco-editor");
  if (editor === null) throw new Error("no editor around the textarea");
  await waitFor(() => expect(textOf(editor)).toMatch(text), { timeout: 5000 });
  return { textarea, editor };
}

// Monaco reads keys from the browser's own input, which user-event does not
// make; it does take a paste like a person's. So text goes in by pasting, and
// the cursor is put in place through the editor.
function theEditor(textarea: HTMLElement): monaco.editor.ICodeEditor {
  const editor = monaco.editor
    .getEditors()
    .find((candidate) => candidate.getDomNode()?.contains(textarea));
  if (editor === undefined) throw new Error("no editor");
  return editor;
}

function selectAll(textarea: HTMLElement): void {
  const editor = theEditor(textarea);
  const model = editor.getModel();
  if (model !== null) editor.setSelection(model.getFullModelRange());
}

function toTheEnd(textarea: HTMLElement): void {
  const editor = theEditor(textarea);
  const model = editor.getModel();
  if (model === null) return;
  const line = model.getLineCount();
  editor.setPosition({
    lineNumber: line,
    column: model.getLineMaxColumn(line),
  });
}

/** Replaces the open file's text, as a paste over all of it. */
async function retype(textarea: HTMLElement, text: string) {
  const user = userEvent.setup();
  await user.click(textarea);
  selectAll(textarea);
  await user.paste(text);
}

/** Puts `text` in one character at a time, as fast as typing goes. */
async function typeIn(textarea: HTMLElement, text: string) {
  const user = userEvent.setup();
  await user.click(textarea);
  for (const char of text) await user.paste(char);
}

const output = (canvasElement: HTMLElement) =>
  within(within(canvasElement).getByRole("region", { name: "Script output" }));

const run = (canvasElement: HTMLElement) =>
  userEvent.click(
    within(canvasElement).getByRole("button", { name: "Run", exact: true }),
  );

/** A margin icon puts the cursor on its line. */
export const GlyphLeadsToItsLine: Story = {
  args: { projectId: broken.id },
  loaders: [() => broken.seed()],
  play: async ({ canvasElement }) => {
    const { editor } = await editorIn(canvasElement, /bogus/);
    const glyph = await waitFor(() => {
      const found = editor.querySelector(
        ".glyph-margin-widgets .codicon-error",
      );
      if (found === null) throw new Error("no error glyph yet");
      return found;
    });
    const box = glyph.getBoundingClientRect();
    await userEvent.pointer({
      keys: "[MouseLeft]",
      target: glyph,
      coords: {
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
        pageX: box.left + box.width / 2,
        pageY: box.top + box.height / 2,
      },
    });
    await waitFor(() =>
      expect(editor.querySelector(".active-line-number")?.textContent).toBe(
        "3",
      ),
    );
  },
};

/** A burst of typing is written once when it starts and once when it ends,
 * not at every key. */
export const TypingWritesOnce: Story = {
  args: { projectId: broken.id },
  loaders: [() => broken.seed()],
  play: async ({ canvasElement }) => {
    const { textarea } = await editorIn(canvasElement, /bogus/);
    const writes = broken.writes();
    toTheEnd(textarea);
    await typeIn(textarea, "\n# burst");
    await broken.saves(/# burst/);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const contents = new Set(writes.texts());
    writes.stop();
    await expect(contents.size).toBe(2);
  },
};

/** A script's files can be read and downloaded. */
export const GeneratedFiles: Story = {
  parameters: at("?file=scripts/interface-table.js"),
  play: async ({ canvasElement }) => {
    await editorIn(canvasElement, /interfaces\.csv/);
    const clicks = spyOn(
      HTMLAnchorElement.prototype,
      "click",
    ).mockImplementation(() => undefined);
    await run(canvasElement);
    const file = (
      await output(canvasElement).findAllByTestId("script-file")
    ).find((item) => item.textContent.includes("interfaces.md"));
    if (file === undefined) throw new Error("no interfaces.md");
    await userEvent.click(file.querySelector("summary") ?? file);
    await expect(file.querySelector("pre")?.textContent).toContain(
      "| mission/drone/power-main |",
    );
    await userEvent.click(
      within(file).getByRole("button", { name: "Download" }),
    );
    const link = clicks.mock.contexts.at(-1);
    clicks.mockRestore();
    await expect(link?.download).toBe("interfaces.md");
  },
};

/** What runs is the text in the editor, saved or not, and a throw is a
 * problem on its line. */
export const RunsTheEditorText: Story = {
  parameters: at("?file=scripts/check-power.js"),
  play: async ({ canvasElement }) => {
    const { textarea } = await editorIn(canvasElement, /Every electronic/);
    await retype(
      textarea,
      'console.log(project.name);\nthrow new Error("too heavy");\n',
    );
    await run(canvasElement);
    const out = output(canvasElement);
    await expect(await out.findByText("Failed")).toBeVisible();
    await expect(out.getByLabelText("Problems")).toHaveTextContent(
      /scripts\/check-power\.js:2\s*Error\s*too heavy/,
    );
    await expect(out.getByLabelText("Log")).toHaveTextContent("drone-system");
  },
};

/** Ctrl+Enter and Cmd+Enter run the open script, and the editor doesn't
 * get the key to add a line. */
export const RunsOnKey: Story = {
  parameters: at("?file=scripts/check-power.js"),
  play: async ({ canvasElement }) => {
    const { textarea, editor } = await editorIn(
      canvasElement,
      /Every electronic/,
    );
    const user = userEvent.setup();
    const seen = fn();
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Enter") seen();
    });
    for (const [key, code, printed] of [
      ["Control", "console.log(6 * 7);", "42"],
      ["Meta", "console.log(6 * 8);", "48"],
    ] as const) {
      await retype(textarea, code);
      await user.keyboard(`{${key}>}{Enter}{/${key}}`);
      await waitFor(() =>
        expect(output(canvasElement).getByLabelText("Log")).toHaveTextContent(
          printed,
        ),
      );
      await expect(editor.querySelectorAll(".view-line")).toHaveLength(1);
    }
    // The page takes the key before the editor, which would add a line.
    await expect(seen).not.toHaveBeenCalled();
  },
};

/** A library has no Run of its own, and a script that imports it gets its
 * text as it is in the editor. */
export const SharedCode: Story = {
  parameters: at("?file=scripts/lib/table.js"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const { textarea } = await editorIn(canvasElement, /export function csv/);
    await expect(
      canvas.queryByRole("button", { name: "Run", exact: true }),
    ).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(textarea);
    toTheEnd(textarea);
    await user.paste("\nexport const answer = 42;\n");
    await user.click(canvas.getByRole("button", { name: /^check-power/ }));
    const script = await editorIn(canvasElement, /Every electronic part/);
    await retype(
      script.textarea,
      'import * as table from "./lib/table.js";\nconsole.log(table.answer);\ntable.',
    );
    // The editor knows what the library exports.
    theEditor(script.textarea).trigger(
      "story",
      "editor.action.triggerSuggest",
      {},
    );
    await expect(
      await within(script.editor as HTMLElement).findByRole(
        "option",
        { name: /^markdown/ },
        { timeout: 10000 },
      ),
    ).toBeVisible();
    theEditor(script.textarea).trigger("story", "hideSuggestWidget", {});
    await userEvent.paste("csv([]);\n");
    await run(canvasElement);
    await waitFor(() =>
      expect(output(canvasElement).getByLabelText("Log")).toHaveTextContent(
        /^42$/,
      ),
    );
    await waitFor(
      () =>
        expect(script.editor.querySelectorAll(".squiggly-error")).toHaveLength(
          0,
        ),
      { timeout: 5000 },
    );
  },
};

/** A script that reports without end stops at the output limit, and the
 * page shows the first 1000 problems and the last. */
export const EndlessOutput: Story = {
  parameters: at("?file=scripts/check-power.js"),
  play: async ({ canvasElement }) => {
    const { textarea } = await editorIn(canvasElement, /Every electronic/);
    await retype(
      textarea,
      'for (;;) console.log("line"), report.warning("problem");\n',
    );
    await run(canvasElement);
    const out = output(canvasElement);
    await expect(
      await out.findByText("Failed", undefined, { timeout: 20000 }),
    ).toBeVisible();
    const problems = within(out.getByLabelText("Problems")).getAllByRole(
      "listitem",
    );
    await expect(problems).toHaveLength(1001);
    await expect(problems.at(-1)).toHaveTextContent(
      "output is larger than 4 MB",
    );
    await expect(
      out.getByText(/first 1000 and the last of \d+\s+problems are shown/),
    ).toBeVisible();
    await expect(
      within(out.getByLabelText("Log")).getAllByRole("listitem"),
    ).toHaveLength(1001);
  },
};

/** A view deleted here is reported against the Flow steps that open it. */
export const DeletedViewInAFlow: Story = {
  parameters: at("?file=flows/mission-signal-check.hcl"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const user = userEvent.setup();
    const missing = () =>
      monaco.editor
        .getModelMarkers({})
        .filter((marker) =>
          marker.message.includes(
            "names the view `quadcopter`, which does not exist",
          ),
        );
    await editorIn(canvasElement, /Drone mission signal check/);
    await expect(missing()).toHaveLength(0);

    const row = canvas
      .getByRole("button", { name: "quadcopter.hcl" })
      .closest("li > div");
    if (!(row instanceof HTMLElement)) throw new Error("no quadcopter.hcl");
    await user.click(within(row).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(dialogState.current?.kind).toBe("confirm"));
    dialogState.answer(true);
    await waitFor(() =>
      expect(
        canvas.queryByRole("button", { name: "quadcopter.hcl" }),
      ).toBeNull(),
    );
    await user.click(
      canvas.getByRole("button", { name: "mission-signal-check.hcl" }),
    );
    const { editor } = await editorIn(
      canvasElement,
      /Drone mission signal check/,
    );
    await waitFor(() => expect(missing()).toHaveLength(2));
    await waitFor(() =>
      expect(
        editor.querySelectorAll(".glyph-margin-widgets .codicon-error"),
      ).not.toHaveLength(0),
    );
  },
};
