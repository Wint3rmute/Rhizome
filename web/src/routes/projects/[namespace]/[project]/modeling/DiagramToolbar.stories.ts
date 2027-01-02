import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import DiagramToolbar from "./DiagramToolbar.svelte";

const SNAP_GRID_SIZE_OPTIONS = [10, 20, 50, 100] as const;

// The toolbar is absolutely positioned (top-centre) — "fullscreen"
// gives it the whole preview iframe to anchor against, same as how
// Navbar.stories.ts uses it for a similarly viewport-anchored component.
const meta = {
  title: "Diagrams/DiagramToolbar",
  component: DiagramToolbar,
  parameters: {
    layout: "fullscreen",
  },
  args: {
    gridVisible: true,
    onzoomtofill: () => {},
  },
} satisfies Meta<typeof DiagramToolbar>;

export default meta;

type Story = StoryObj<typeof meta>;

const fullArgs = {
  badgesVisible: true,
  snapEnabled: false,
  snapActive: false,
  snapGridSize: SNAP_GRID_SIZE_OPTIONS[0],
  snapGridSizeOptions: SNAP_GRID_SIZE_OPTIONS,
  gridVisible: true,
  autoLayoutRunning: false,
  onautolayout: () => {},
  onzoomtofill: () => {},
  onaddcomponent: () => {},
  onaddannotation: () => {},
};

export const Default: Story = {
  args: fullArgs,
  play: async ({ canvasElement }) => {
    // The full modeling toolbar shows subtle kbd hints for every action
    // that has a single-key shortcut (N/G/F). Snap has none: S only means
    // "new view from selection".
    const canvas = within(canvasElement);
    const toolbar = canvas.getByTestId("diagram-toolbar");
    await expect(toolbar).toBeInTheDocument();
    const scope = within(toolbar);
    await expect(
      scope.getByRole("button", { name: "Diagnostics" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(scope.getByText("Diagnostics")).toBeVisible();
    await expect(scope.queryByText("S")).not.toBeInTheDocument();
    await expect(scope.queryByText("C")).not.toBeInTheDocument();
    await expect(scope.getByText("N")).toBeInTheDocument();
    await expect(scope.getByText("G")).toBeInTheDocument();
    await expect(scope.getByText("F")).toBeInTheDocument();
  },
};

export const SnapActive: Story = {
  tags: ["no-vrt"],
  args: {
    ...fullArgs,
    snapEnabled: true,
    snapActive: true,
  },
};

export const AutoLayoutRunning: Story = {
  tags: ["no-vrt"],
  args: {
    ...fullArgs,
    autoLayoutRunning: true,
  },
};

// The minimal toolbar re-used on explore/ and inventory/: only the "Grid"
// on/off swap and "Zoom to fill". Omitting the snap/auto-layout/add
// callbacks hides those buttons — this story locks that subset in (VRT).
export const Minimal: Story = {
  tags: ["no-vrt"],
  args: {},
  play: async ({ canvasElement }) => {
    // Minimal still hints G/F; C/N belong to the modeling-only add buttons.
    const canvas = within(canvasElement);
    const toolbar = canvas.getByTestId("diagram-toolbar");
    await expect(toolbar).toBeInTheDocument();
    const scope = within(toolbar);
    await expect(scope.getByText("G")).toBeInTheDocument();
    await expect(scope.getByText("F")).toBeInTheDocument();
    await expect(scope.queryByText("Diagnostics")).not.toBeInTheDocument();
    await expect(scope.queryByText("S")).not.toBeInTheDocument();
    await expect(scope.queryByText("C")).not.toBeInTheDocument();
    await expect(scope.queryByText("N")).not.toBeInTheDocument();
  },
};

// Constrains this story to a tablet-width viewport, unlike the other
// stories above (which render "fullscreen", giving the toolbar far more
// room than it actually has in the real app, where it's squeezed
// between two fixed-width sidebars). This is the story that would have
// caught the text-overflow/wrapping bug that only showed up once
// deployed, not in a full-width story.
export const NarrowCanvas: Story = {
  args: fullArgs,
  globals: {
    viewport: { value: "tablet" },
  },
  parameters: {
    layout: "centered",
  },
};
