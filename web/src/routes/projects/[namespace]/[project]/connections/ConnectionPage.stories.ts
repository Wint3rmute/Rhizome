import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import AppContentShell from "../../../../../components/AppContentShell.svelte";
import { storyProject } from "../../../../../storyProject";
import ConnectionPage from "./ConnectionPage.svelte";

// The Connections page on a project of its own, as the app opens it.
const MODEL = `protocol "payment" {}
component "bank" {
  leaf = true
  port "pay" { protocol = "payment" }
}
system "banking" {
  instance "bank-a" { source = "bank" }
  instance "bank-b" { source = "bank" }
  connection "fund-transfer" {
    from        = "bank-a/pay"
    to          = "bank-b/pay"
    realized_by = ["missing"]
  }
}
`;
const project = storyProject("Connection page", { "main.hcl": MODEL });
const valid = storyProject("Connection page without errors", {
  "main.hcl": MODEL.replace('realized_by = ["missing"]', ""),
});

const meta = {
  title: "Pages/Connection page",
  component: ConnectionPage,
  parameters: { layout: "fullscreen" },
  decorators: [() => ({ Component: AppContentShell })],
  tags: ["no-vrt"],
  args: { projectId: project.id, name: "fund-transfer" },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ConnectionPage>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A realization that names no connection: the page links to the compiler's
 * error on its line instead of drawing a route. */
export const InvalidRealization: Story = {
  play: async ({ canvasElement }) => {
    const line =
      MODEL.split("\n").findIndex((row) =>
        row.includes('connection "fund-transfer"'),
      ) + 1;
    const diagnostic = await within(canvasElement).findByRole(
      "link",
      { name: /E017.*missing/ },
      { timeout: 5000 },
    );
    await expect(diagnostic).toHaveAttribute(
      "href",
      `/projects/${project.id}/code?file=main.hcl&line=${String(line)}`,
    );
  },
};

export const NotFound: Story = {
  args: { projectId: valid.id, name: "missing" },
  loaders: [() => valid.seed()],
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(
        "Connection not found",
        {},
        { timeout: 5000 },
      ),
    ).toBeVisible();
  },
};
