import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { EDITOR_MODE_STORAGE_KEY } from "../../../../../components/editor/editorMode";
import { loadRichEditor } from "../../../../../components/editor/loadRichEditor";
import { storyProject } from "../../../../../storyProject";
import { storedOnlyHere } from "../../../../../storyStorage";
import Inventory from "./Inventory.svelte";
import { inventoryPanes } from "./panes";

// The Docs tab of a component in Inventory: what is typed lands in its
// `docs/<label>.md` without a Save button, as rich text and as Markdown, and
// the viewer shows it.
const project = storyProject("Inventory docs", {
  "main.hcl": `component "pump" {
  leaf = true
}

system "main" {
  instance "pump" { source = "pump" }
}
`,
});

const meta = {
  title: "Pages/Inventory/Docs",
  component: Inventory,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto: fn() } },
  },
  tags: ["no-vrt"],
  args: { projectId: project.id, requestedLabel: "pump" },
  beforeEach: async () => {
    const restore = storedOnlyHere(EDITOR_MODE_STORAGE_KEY, "rich");
    await loadRichEditor();
    return restore;
  },
  loaders: [
    () => {
      inventoryPanes.forget();
      return project.seed();
    },
  ],
} satisfies Meta<typeof Inventory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WritesTheDocs: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const user = userEvent.setup();
    const viewer = await page.findByTestId("inventory-doc-viewer");
    await expect(viewer).toHaveTextContent("No documentation yet");
    const edit = () =>
      user.click(page.getByTestId("inventory-doc-edit-button"));
    const editor = () => page.getByRole("textbox", { name: "Documentation" });

    // It opens empty and takes the focus, so typing starts at once.
    await edit();
    await waitFor(() => expect(editor()).toHaveFocus());
    await user.click(page.getByRole("button", { name: "Heading" }));
    await user.keyboard("Limits{Enter}Keep it dry.");
    await waitFor(async () =>
      expect(await project.read("docs/pump.md")).toBe(
        "## Limits\n\nKeep it dry.",
      ),
    );
    await user.click(page.getByTestId("inventory-doc-cancel-button"));
    await expect(
      within(page.getByTestId("inventory-doc-viewer")).getByRole("heading", {
        name: "Limits",
      }),
    ).toBeVisible();

    // An existing text opens with the caret at its top, in both modes, and
    // Done right after typing keeps the text.
    await edit();
    await waitFor(() => expect(editor()).toHaveFocus());
    await user.keyboard("Hard ");
    await user.click(page.getByRole("button", { name: "Switch to Markdown" }));
    await waitFor(() => expect(editor()).toHaveFocus());
    await user.keyboard("# All{Enter}{Enter}");
    await user.click(page.getByTestId("inventory-doc-cancel-button"));
    const shown = within(page.getByTestId("inventory-doc-viewer"));
    await expect(shown.getByRole("heading", { name: "All" })).toBeVisible();
    await expect(
      shown.getByRole("heading", { name: "Hard Limits" }),
    ).toBeVisible();
    await waitFor(async () =>
      expect(await project.read("docs/pump.md")).toBe(
        "# All\n\n## Hard Limits\n\nKeep it dry.",
      ),
    );
  },
};
