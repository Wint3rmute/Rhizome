import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import Inventory from "./Inventory.svelte";
import { inventoryPanes } from "./panes";

// The Style tab in Inventory starts at the model's values and writes to the
// model, never to a view that shows the component or the system.
const MODEL = `component "probe" {
  leaf  = true
  color = "teal"
}

system "main" {
  instance "probe" { source = "probe" }
}
`;
const VIEW = `view "main" {
  system = "main"

  node "main/probe" {
    x = 100
    y = 100
  }
}
`;
const project = storyProject("Inventory style", {
  "main.hcl": MODEL,
  "views/main.hcl": VIEW,
});

const meta = {
  title: "Pages/Inventory/Style",
  component: Inventory,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto: fn() } },
  },
  tags: ["no-vrt"],
  args: { projectId: project.id },
  loaders: [
    () => {
      inventoryPanes.forget();
      return project.seed();
    },
  ],
} satisfies Meta<typeof Inventory>;

export default meta;
type Story = StoryObj<typeof meta>;

async function styleTab(canvasElement: HTMLElement) {
  const page = within(canvasElement);
  const user = userEvent.setup();
  await user.click(await page.findByRole("tab", { name: "Style" }));
  const style = within(await page.findByTestId("inventory-style-fields"));
  return { user, style };
}

export const ComponentInTheModel: Story = {
  args: { requestedLabel: "probe" },
  play: async ({ canvasElement }) => {
    const { user, style } = await styleTab(canvasElement);
    await expect(style.getByLabelText(/^color$/i)).toHaveValue("teal");
    await user.selectOptions(style.getByLabelText(/^border$/i), "dotted");
    await waitFor(async () =>
      expect(await project.read("main.hcl")).toMatch(/border\s+= "dotted"/),
    );
    const model = await project.read("main.hcl");
    await expect(model).toMatch(/color\s+= "teal"/);
    await expect(model).not.toContain("text_align");
    await expect(await project.read("views/main.hcl")).toBe(VIEW);
  },
};

export const SystemInTheModel: Story = {
  args: { requestedLabel: "main" },
  play: async ({ canvasElement }) => {
    const { user, style } = await styleTab(canvasElement);
    const fullName = style.getByLabelText(/full name/i);
    await user.type(fullName, "Main test system");
    await user.tab();
    await waitFor(async () =>
      expect(await project.read("main.hcl")).toMatch(
        /system "main" \{\s*full_name = "Main test system"/,
      ),
    );
    await expect(await project.read("views/main.hcl")).toBe(VIEW);
  },
};
