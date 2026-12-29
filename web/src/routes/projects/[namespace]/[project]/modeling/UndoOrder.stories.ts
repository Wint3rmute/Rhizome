import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import {
  canvasOf,
  canvasTexts,
  centerOf,
  nodeOrigin,
  pinCanvasSize,
  placeCheckbox,
  placedNode,
  rectOf,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// Undo on the Modeling page goes back one step at a time, in the order the
// edits were made, across the model and the view, and only on the open view.
const project = storyProject("Undo order", {
  "main.hcl": `component "box" {
  leaf = true
}

system "rig" {
  instance "lamp" { source = "box" }
  instance "fan" { source = "box" }
}
`,
  "views/rig.hcl": `view "rig" {
  system = "rig"
  node "rig/lamp" {
    x = 300
    y = 200
    width = 160
    height = 100
  }
}
`,
  "views/other.hcl": `view "other" {
  system = "rig"
  node "rig/fan" {
    x = 300
    y = 200
    width = 160
    height = 100
  }
}
`,
});

const meta = {
  title: "Pages/Diagrams/Undo Order",
  component: ModelingPage,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto: fn() } },
  },
  tags: ["no-vrt"],
  args: { projectId: project.id, requestedView: "rig.hcl" },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const user = userEvent.setup();
  return {
    page: within(canvasElement),
    user,
    x: (label: string) => nodeOrigin(placedNode(canvasElement, label)).x,
    undo: () => user.keyboard("{Control>}z{/Control}"),
  };
}

/** Each press of an arrow key is a step of its own. */
export const EveryArrowPress: Story = {
  play: async ({ canvasElement }) => {
    const { user, x, undo } = await open(canvasElement);
    await user.click(placedNode(canvasElement, "lamp"));
    const start = x("lamp");
    await user.keyboard("{ArrowRight}{ArrowRight}");
    await expect(x("lamp") - start).toBe(20);
    await undo();
    await waitFor(() => expect(x("lamp") - start).toBe(10));
    await undo();
    await waitFor(() => expect(x("lamp") - start).toBe(0));
  },
};

/** A drag after a change to the model is undone first, and then the change. */
export const DragAfterAModelChange: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, x, undo } = await open(canvasElement);
    await user.click(page.getByRole("button", { name: "+ Component" }));
    const modal = page.getByTestId("create-component-modal");
    const name = modal.querySelector("#new-comp-name");
    if (!name) throw new Error("no name field");
    await user.type(name, "bulb");
    await user.click(
      within(modal).getByRole("button", { name: "Create definition" }),
    );
    await waitFor(() => expect(canvasTexts(canvasElement)).toContain("bulb"));
    const start = x("bulb");

    const bulb = placedNode(canvasElement, "bulb");
    const from = centerOf(rectOf(bulb));
    const canvas = canvasOf(canvasElement);
    await user.pointer([
      { target: bulb, coords: { clientX: from.x, clientY: from.y } },
      "[MouseLeft>]",
      {
        target: canvas,
        coords: { clientX: from.x + 60, clientY: from.y + 30 },
      },
      {
        target: canvas,
        coords: { clientX: from.x + 120, clientY: from.y + 60 },
      },
      "[/MouseLeft]",
    ]);
    await expect(x("bulb")).not.toBe(start);

    await undo();
    await waitFor(() => expect(x("bulb")).toBe(start));
    await undo();
    await waitFor(() =>
      expect(canvasTexts(canvasElement)).not.toContain("bulb"),
    );
  },
};

/** What was done on one view is not undone on another. */
export const AfterAViewSwitch: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, undo } = await open(canvasElement);
    const tree = within(page.getByTestId("modeling-pane-left"));
    await user.click(placeCheckbox(canvasElement, "fan"));
    await waitFor(() => expect(canvasTexts(canvasElement)).toContain("fan"));

    await user.click(tree.getByRole("button", { name: "other.hcl" }));
    await waitFor(() =>
      expect(canvasTexts(canvasElement)).not.toContain("lamp"),
    );
    const boxes = () =>
      [
        ...canvasElement.querySelectorAll<HTMLInputElement>(
          '[data-testid="modeling-pane-left"] input[type="checkbox"]',
        ),
      ].map((box) => box.checked);
    const before = boxes();
    await user.click(canvasOf(canvasElement));
    await undo();
    await expect(page.getByTestId("activity-hint")).toHaveTextContent(
      "No more actions to undo",
    );
    await expect(boxes()).toEqual(before);
  },
};
