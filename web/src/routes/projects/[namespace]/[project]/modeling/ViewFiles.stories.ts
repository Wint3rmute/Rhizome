import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import { pinCanvasSize, placedNode } from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// What the Modeling page does to the file of a view it opens.
const MODEL = `component "box" {
  leaf = true
}

system "main" {
  instance "one" { source = "box" }
}
`;
const HAND_WRITTEN = `# Why this view exists.
view "main" { # written by hand
  system = "main"
  node "main/one" {
    y = 100
    x = 100
  }
}
`;
const BROKEN = HAND_WRITTEN.replace("x = 100", "x = ");

const written = storyProject("Hand-written view", {
  "main.hcl": MODEL,
  "views/main.hcl": HAND_WRITTEN,
});
const broken = storyProject("Broken view", {
  "main.hcl": MODEL,
  "views/main.hcl": BROKEN,
});

const meta = {
  title: "Pages/Diagrams/View Files",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: written.id },
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

// Longer than the page waits before it saves.
const aSave = () => new Promise((resolve) => setTimeout(resolve, 300));

export const KeepsTheTextUntilAnEdit: Story = {
  loaders: [() => written.seed()],
  play: async ({ canvasElement }) => {
    await pinCanvasSize(canvasElement);
    const user = userEvent.setup();
    const text = () => written.read("views/main.hcl");
    await user.click(await waitFor(() => placedNode(canvasElement, "one")));
    await aSave();
    await expect(await text()).toBe(HAND_WRITTEN);

    await user.keyboard("{ArrowRight}");
    await written.saves(/x\s+= 1[1-9]\d*/, "views/main.hcl");
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () => expect(await text()).toBe(HAND_WRITTEN));
  },
};

export const LeavesABrokenFileAlone: Story = {
  args: { projectId: broken.id },
  loaders: [() => broken.seed()],
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await page.findByRole("heading", { name: "This view can't be read" });
    await expect(
      page.getByRole("link", { name: "Open code to fix" }),
    ).toHaveAttribute(
      "href",
      `/projects/${broken.id}/code?file=views%2Fmain.hcl`,
    );
    await aSave();
    await expect(await broken.read("views/main.hcl")).toBe(BROKEN);
  },
};
