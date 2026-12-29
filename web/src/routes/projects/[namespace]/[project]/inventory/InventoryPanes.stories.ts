import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { dragTo } from "../../../../../storyDrag";
import { storyProject } from "../../../../../storyProject";
import { storedOnlyHere } from "../../../../../storyStorage";
import Inventory from "./Inventory.svelte";

// Inventory's side panels: dragged and moved by keys between 200 px and 40%
// of the window, without selecting text, and a hidden panel stays hidden on
// the next visit.
const LAYOUT_KEY = "rhizome-inventory-layout:v1";
const project = storyProject("Inventory panes", {
  "main.hcl": `component "lamp" {
  leaf = true
}

system "home" {
  instance "lamp" { source = "lamp" }
}
`,
});

const meta = {
  title: "Pages/Inventory/Panes",
  component: Inventory,
  parameters: {
    layout: "fullscreen",
    // A desktop window, where 40% of it is more than 200 px.
    viewport: {
      defaultViewport: "desktop",
      viewports: {
        desktop: {
          name: "Desktop",
          styles: { width: "1280px", height: "800px" },
        },
      },
    },
  },
  tags: ["no-vrt"],
  args: { projectId: project.id },
  beforeEach: () => storedOnlyHere(LAYOUT_KEY, "{}"),
  loaders: [() => project.seed()],
} satisfies Meta<typeof Inventory>;

export default meta;
type Story = StoryObj<typeof meta>;

const width = (canvasElement: HTMLElement, testId: string) =>
  within(canvasElement).getByTestId(testId).getBoundingClientRect().width;

export const Resizes: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const left = () => width(canvasElement, "inventory-pane-left");
    const splitter = await canvas.findByTestId("inventory-splitter-left");

    const before = left();
    const box = splitter.getBoundingClientRect();
    await dragTo(splitter, { x: box.left + 100 });
    await expect(left()).toBeGreaterThan(before + 80);
    // While a splitter is held, the page keeps the pointer from selecting
    // the text it crosses.
    const user = userEvent.setup();
    await user.pointer({ keys: "[MouseLeft>]", target: splitter });
    await expect(document.body).toHaveClass("pane-dragging");
    await user.pointer({ keys: "[/MouseLeft]", target: splitter });
    await expect(document.body).not.toHaveClass("pane-dragging");
    await dragTo(splitter, { x: -100 });
    await expect(Math.abs(left() - 200)).toBeLessThan(2);
    await dragTo(splitter, { x: window.innerWidth - 10 });
    await expect(Math.abs(left() - window.innerWidth * 0.4)).toBeLessThan(2);

    const right = () => width(canvasElement, "inventory-pane-right");
    const narrow = right();
    canvas.getByRole("slider", { name: "Resize details panel" }).focus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect(right()).toBeGreaterThan(narrow);
  },
};

export const RemembersAHiddenPanel: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Hide Inventory Browser" }),
    );
    await waitFor(() =>
      expect(canvas.getByTestId("inventory-pane-left")).not.toBeVisible(),
    );
    await expect(
      (
        JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "{}") as {
          leftHidden?: boolean;
        }
      ).leftHidden,
    ).toBe(true);
  },
};

export const OpensWithTheHiddenPanel: Story = {
  beforeEach: () =>
    storedOnlyHere(LAYOUT_KEY, JSON.stringify({ leftHidden: true })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: "Show Inventory Browser" }),
    ).toBeVisible();
    await expect(canvas.getByTestId("inventory-pane-left")).not.toBeVisible();
    await expect(canvas.getByTestId("inventory-pane-right")).toBeVisible();
  },
};
