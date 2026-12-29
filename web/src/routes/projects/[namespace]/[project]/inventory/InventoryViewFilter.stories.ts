import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import Inventory from "./Inventory.svelte";
import { inventoryPanes } from "./panes";

// "Only with defined views" in the Inventory Browser: on Components it keeps
// the definitions with a view of their own, on Systems the systems a view is
// bound to. Protocols have no views, so the box isn't there, and it keeps its
// state across tabs.
const project = storyProject("Inventory view filter", {
  "main.hcl": `component "has-view" {
  leaf = true
}

component "no-view" {
  leaf = true
}

system "main" {
}

system "with-view-sys" {
  instance "has-view" { source = "has-view" }
}
`,
  "views/has-view.hcl": 'view "has-view" {\n  system = "with-view-sys"\n}\n',
  "views/with-view-sys.hcl":
    'view "with-view-sys" {\n  system = "with-view-sys"\n}\n',
});

const meta = {
  title: "Pages/Inventory/View Filter",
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

export const OnlyWithViews: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const user = userEvent.setup();
    const tab = (name: string) => user.click(page.getByRole("tab", { name }));
    const filter = () =>
      page.queryByRole("checkbox", { name: "Only with defined views" });
    const cards = () =>
      within(page.getByTestId("inventory-pane-left"))
        .queryAllByTestId("inventory-card")
        .map((card) => card.textContent);
    const listed = (label: string) =>
      cards().some((text) => new RegExp(`\\b${label}\\b`).test(text));

    await page.findByRole("tab", { name: "Components" });
    await tab("Components");
    await waitFor(() => expect(listed("no-view")).toBe(true));
    await expect(listed("has-view")).toBe(true);
    await user.click(
      page.getByRole("checkbox", { name: "Only with defined views" }),
    );
    await waitFor(() => expect(listed("no-view")).toBe(false));
    await expect(listed("has-view")).toBe(true);

    // Systems share the box, already ticked.
    await tab("Systems");
    await expect(filter()).toBeChecked();
    await waitFor(() => expect(listed("with-view-sys")).toBe(true));
    await expect(listed("main")).toBe(false);
    await user.click(
      page.getByRole("checkbox", { name: "Only with defined views" }),
    );
    await waitFor(() => expect(listed("main")).toBe(true));
    await user.click(
      page.getByRole("checkbox", { name: "Only with defined views" }),
    );

    await tab("Protocols");
    await expect(filter()).toBeNull();
    await tab("Components");
    await expect(filter()).toBeChecked();
  },
};
