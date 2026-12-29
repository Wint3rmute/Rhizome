import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import { storyProject } from "../storyProject";
import ProjectStatusBar from "./ProjectStatusBar.svelte";

// The bar under every project page, fed by the project's compile: its score
// and strictness sit in the bar.
const project = storyProject("Status bar", {
  "main.hcl": `component "lamp" {
  full_name = "Desk lamp"
  leaf      = true
}

system "home" {
  full_name = "Home"
  instance "lamp" { source = "lamp" }
}
`,
});

const meta = {
  title: "Overview/ProjectStatusBar",
  component: ProjectStatusBar,
  tags: ["no-vrt"],
  // The project the global decorator compiles for the bar.
  args: { projectId: project.id },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ProjectStatusBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ScoreAndStrictness: Story = {
  play: async ({ canvasElement }) => {
    const bar = within(
      await within(canvasElement).findByTestId("diagnostics-status-bar"),
    );
    await expect(
      await bar.findByTitle(/Architecture maturity/),
    ).toBeInTheDocument();
    await expect(bar.getByLabelText("Strictness")).toBeVisible();
  },
};
