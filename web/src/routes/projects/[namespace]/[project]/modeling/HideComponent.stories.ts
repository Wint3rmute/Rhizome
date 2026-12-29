import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import {
  canvasOf,
  canvasTexts,
  pinCanvasSize,
  placeCheckbox,
  placedNode,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// Hiding a component takes it out of the open view and leaves the model as it
// is. The activity hint says what the keys did.
const project = storyProject("Hide component", {
  "main.hcl": `component "sensor" {
  leaf = true
}

system "rig" {
  instance "probe" { source = "sensor" }
}
`,
  "views/rig.hcl": `view "rig" {
  system = "rig"
  node "rig/probe" {
    x = 300
    y = 200
    width = 160
    height = 100
  }
}
`,
});

const meta = {
  title: "Pages/Diagrams/Hide Component",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: project.id },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const before = await project.read();
  const shown = (yes: boolean) =>
    waitFor(() =>
      expect(canvasTexts(canvasElement).includes("probe")).toBe(yes),
    );
  const hint = () => page.getByTestId("activity-hint");
  return {
    page,
    user,
    shown,
    hint,
    /** Hidden from the view, still in the model with an empty tree box. */
    hidden: async () => {
      await shown(false);
      await expect(placeCheckbox(canvasElement, "probe")).not.toBeChecked();
      await expect(await project.read()).toBe(before);
    },
  };
}

export const FromTheMenu: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, shown, hidden } = await open(canvasElement);
    await user.pointer([
      { target: placedNode(canvasElement, "probe") },
      "[MouseRight]",
    ]);
    const menu = within(await page.findByTestId("context-menu"));
    for (const row of [
      /hide from this view/i,
      /jump to documentation/i,
      // No detail view yet, so the row offers to make one.
      /create a detailed view/i,
      /new child component/i,
    ])
      await expect(menu.getByRole("menuitem", { name: row })).toBeVisible();
    await expect(
      [...page.getByTestId("context-menu").querySelectorAll("kbd")].map((key) =>
        key.textContent.trim(),
      ),
    ).toContain("D");

    await user.click(
      menu.getByRole("menuitem", { name: /hide from this view/i }),
    );
    await waitFor(() => expect(page.queryByTestId("context-menu")).toBeNull());
    await hidden();
    await user.click(canvasOf(canvasElement));
    await user.keyboard("{Control>}z{/Control}");
    await shown(true);
  },
};

export const WithTheDeleteKey: Story = {
  play: async ({ canvasElement }) => {
    const { user, shown, hidden, hint } = await open(canvasElement);
    await user.click(placedNode(canvasElement, "probe"));
    await user.keyboard("{Delete}");
    await hidden();
    await expect(hint()).toHaveTextContent("Component probe hidden");
    await expect(hint().querySelector("code.inline-code")).toHaveTextContent(
      "probe",
    );
    await user.keyboard("{Control>}z{/Control}");
    await shown(true);
    await expect(hint()).toHaveTextContent(/^Undo$/);
    await user.keyboard("{Control>}y{/Control}");
    await shown(false);
    await expect(hint()).toHaveTextContent(/^Redo$/);
  },
};

export const Hints: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, hint } = await open(canvasElement);
    await user.click(canvasOf(canvasElement));
    await user.keyboard("{Control>}z{/Control}");
    await expect(hint()).toHaveTextContent("No more actions to undo");
    await user.keyboard("{Control>}y{/Control}");
    await expect(hint()).toHaveTextContent("No more actions to redo");

    await user.click(
      within(page.getByTestId("diagram-toolbar")).getByRole("button", {
        name: "Zoom to fill",
      }),
    );
    await expect(hint()).toHaveTextContent("Zoomed to fill");
    // Another hint first, so that F has to bring it back.
    await user.click(canvasOf(canvasElement));
    await user.keyboard("{Control>}z{/Control}");
    await expect(hint()).toHaveTextContent("No more actions to undo");
    await user.keyboard("f");
    await waitFor(() => expect(hint()).toHaveTextContent("Zoomed to fill"));
  },
};
