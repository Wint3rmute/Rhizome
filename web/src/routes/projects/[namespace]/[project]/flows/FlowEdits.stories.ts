import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";
import AppContentShell from "../../../../../components/AppContentShell.svelte";
import { EDITOR_MODE_STORAGE_KEY } from "../../../../../components/editor/editorMode";
import { get_example_projects } from "../../../../../rhizome_wasm_wrapper";
import { storyProject } from "../../../../../storyProject";
import { storedOnlyHere } from "../../../../../storyStorage";
import FlowWorkspace from "./FlowWorkspace.svelte";

// Editing a Flow of the drone example: it is renamed and deleted, a step's
// broken references are listed to be removed, and a step's text is rich
// text.
const FILE = "flows/mission-signal-check.hcl";
const drone = () =>
  storyProject(
    "Flow edits",
    Object.fromEntries(
      (get_example_projects().find((e) => e.id === "drone")?.files ?? []).map(
        (file) => [file.path, file.content],
      ),
    ),
  );

const onNavigate = fn();

const meta = {
  title: "Pages/Flows/Edits",
  component: FlowWorkspace,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: {
    projectId: drone().id,
    flowLabel: "mission-signal-check",
    mode: "edit",
    stepLabel: undefined,
    search: "",
    onNavigate,
    onExit: fn(),
  },
  beforeEach: () => storedOnlyHere(EDITOR_MODE_STORAGE_KEY, "rich"),
  loaders: [
    () => {
      onNavigate.mockClear();
      return drone().seed();
    },
  ],
  decorators: [() => ({ Component: AppContentShell })],
} satisfies Meta<typeof FlowWorkspace>;

export default meta;
type Story = StoryObj<typeof meta>;

const flow = () => drone().read(FILE);
const gone = async () => {
  try {
    await flow();
    return false;
  } catch {
    return true;
  }
};

/** The title is saved on Enter; deleting the Flow goes back to the list,
 * and undo brings it back. */
export const RenameAndDelete: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const user = userEvent.setup();
    const name = await canvas.findByLabelText("Flow title");
    await user.clear(name);
    await user.type(name, "Signal walk{Enter}");
    await waitFor(async () =>
      expect(await flow()).toContain('full_name   = "Signal walk"'),
    );

    await user.click(canvas.getByRole("button", { name: "Delete Flow" }));
    await user.click(await canvas.findByTestId("delete-flow-confirm"));
    await waitFor(async () => expect(await gone()).toBe(true));
    await expect(String(onNavigate.mock.lastCall?.[0])).toMatch(/\/flows$/);

    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () =>
      expect(await flow()).toContain('full_name   = "Signal walk"'),
    );
  },
};

/** The list's menu copies a Flow's link and deletes it. */
export const ListMenu: Story = {
  args: { mode: "play" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const user = userEvent.setup();
    const copied = spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const list = within(await canvas.findByTestId("flow-list"));
    const more = () =>
      list.getByRole("button", {
        name: "More for Drone mission signal check",
      });
    await user.click(await waitFor(more));
    await user.click(list.getByRole("button", { name: "Copy link" }));
    await waitFor(() =>
      expect(String(copied.mock.lastCall?.[0])).toMatch(
        /\/projects\/.+\/flows\/mission-signal-check\/play$/,
      ),
    );
    copied.mockRestore();

    await user.click(more());
    await user.click(list.getByRole("button", { name: "Delete", exact: true }));
    await user.click(await canvas.findByTestId("delete-flow-confirm"));
    await waitFor(() =>
      expect(
        list.queryByRole("link", { name: /Drone mission signal check/ }),
      ).toBeNull(),
    );
    await waitFor(async () => expect(await gone()).toBe(true));
  },
};

/** After a change of view, what the step highlights but the new view's
 * system lacks is listed, and each can be taken off. */
export const BrokenReferences: Story = {
  args: { stepLabel: "control-link" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const user = userEvent.setup();
    await user.click(
      await canvas.findByRole("button", { name: "Change view" }),
    );
    const picker = within(await canvas.findByTestId("flow-view-picker"));
    await waitFor(() =>
      expect(
        picker.getByRole("combobox", { name: "Search views" }),
      ).toHaveFocus(),
    );
    await user.keyboard("ground-control");
    await user.click(
      within(canvas.getByTestId("flow-view-options")).getByRole("option", {
        name: "ground-control",
        exact: true,
      }),
    );
    await waitFor(() =>
      expect(canvas.getByTestId("flow-editor-view")).toHaveTextContent(
        "ground-control",
      ),
    );
    const broken = () => [
      ...(canvas
        .queryByTestId("flow-editor-highlights")
        ?.querySelectorAll<HTMLElement>('li[data-status="missing"]') ?? []),
    ];
    const targets = [
      "mission/drone/radio-rx",
      "mission/ground-station/transmitter",
      "mission/drone-control",
    ];
    await waitFor(() => expect(broken()).toHaveLength(targets.length));
    for (const target of targets) {
      const item = broken().find((li) => li.textContent.includes(target));
      if (item === undefined) throw new Error(`${target} is not listed`);
      await user.click(within(item).getByRole("checkbox"));
    }
    await waitFor(() =>
      expect(canvas.queryByTestId("flow-editor-highlights")).toBeNull(),
    );
  },
};

/** A step's description is rich text, saved as Markdown when the field is
 * left, and undo puts the old text back. */
export const RichDescription: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const user = userEvent.setup();
    const before = await flow();
    // The field is drawn again once the Flow is read: wait for its text.
    const text = await waitFor(async () => {
      const field = canvas.getByRole("textbox", { name: "Step description" });
      await expect(field).toHaveTextContent(/ground station\.$/);
      return field;
    });
    await user.click(text);
    await waitFor(() => expect(text).toHaveFocus());
    await user.keyboard("{Control>}a{/Control}");
    await user.keyboard("Send the **first** command.");
    await waitFor(() =>
      expect(text.querySelector("strong")).toHaveTextContent("first"),
    );
    await user.click(
      canvas.getByRole("button", { name: "Switch to Markdown" }),
    );
    const markdown = canvas.getByRole("textbox", { name: "Step description" });
    await expect(markdown).toHaveValue("Send the **first** command.");
    await expect(await flow()).toBe(before);

    canvas.getByLabelText("Step title").focus();
    await waitFor(async () =>
      expect(await flow()).toContain("Send the **first** command."),
    );
    canvas.getByLabelText("Step title").blur();
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () => expect(await flow()).toBe(before));
    await waitFor(() =>
      expect(
        canvas.getByRole<HTMLTextAreaElement>("textbox", {
          name: "Step description",
        }).value,
      ).toMatch(/ground station\.$/),
    );
  },
};
