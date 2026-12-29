import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, within } from "storybook/test";
import { storedOnlyHere } from "../storyStorage";
import {
  setWarningLevel,
  WARNING_LEVEL_STORAGE_KEY,
} from "../WarningLevelState.svelte";
import { storyProject } from "../storyProject";
import ProjectModelProvider from "./ProjectModelProvider.svelte";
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
  // The bar reads the project it is in from the provider the app puts
  // around pages.
  decorators: [
    () => ({
      Component: ProjectModelProvider,
      props: { projectId: project.id },
    }),
  ],
  loaders: [() => project.seed()],
} satisfies Meta<typeof ProjectStatusBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ScoreAndStrictness: Story = {
  beforeEach: () => storedOnlyHere(WARNING_LEVEL_STORAGE_KEY, '"component"'),
  play: async ({ canvasElement }) => {
    const bar = within(
      await within(canvasElement).findByTestId("diagnostics-status-bar"),
    );
    await expect(
      await bar.findByTitle(/Architecture maturity/),
    ).toBeInTheDocument();
    // A strictness picked here is kept for the next visit.
    const strictness = bar.getByLabelText("Strictness");
    await expect(strictness).toHaveValue("component");
    await userEvent.selectOptions(strictness, "business");
    await expect(localStorage.getItem(WARNING_LEVEL_STORAGE_KEY)).toBe(
      '"business"',
    );
    setWarningLevel("component");
  },
};
