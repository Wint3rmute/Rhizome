import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { dialogState } from "../../../../../DialogState.svelte";
import { get_example_projects } from "../../../../../rhizome_wasm_wrapper";
import { storyProject } from "../../../../../storyProject";
import { canvasOf, canvasTexts, pinCanvasSize } from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// Flows name views and connections: renaming one on the Modeling page
// rewrites the Flow too, undo puts it back, and deleting one first lists the
// Flow steps that use it.
const FLOW = "flows/mission-signal-check.hcl";
const NAME = "Flow follows";
const drone = () =>
  storyProject(
    NAME,
    Object.fromEntries(
      (get_example_projects().find((e) => e.id === "drone")?.files ?? []).map(
        (file) => [file.path, file.content],
      ),
    ),
  );

const meta = {
  title: "Pages/Diagrams/Flow Follows",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: drone().id, requestedView: "mission.hcl" },
  loaders: [() => drone().seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const project = drone();
  const flow = () => project.read(FLOW);
  /** The row of a view in the list of views. */
  const viewRow = (path: string) => {
    const button = within(page.getByTestId("modeling-pane-left")).getByRole(
      "button",
      { name: path, exact: true },
    );
    const row = button.closest("li > div");
    if (!(row instanceof HTMLElement)) throw new Error(`no row for ${path}`);
    return within(row);
  };
  return { page, user, project, flow, viewRow };
}

/** A connection and a view renamed on this page are renamed in the Flow,
 * and one undo each puts it back. */
export const Renames: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, project, flow, viewRow } = await open(canvasElement);
    const original = await flow();
    await expect(original).toContain('"mission/drone-control"');

    await user.click(
      within(await page.findByTestId("connection-row-drone-control")).getByRole(
        "button",
        { name: "Inspect connection drone-control" },
      ),
    );
    const name = await within(
      await page.findByTestId("connection-inspector"),
    ).findByLabelText("Connection name");
    await expect(name).toHaveValue("drone-control");
    await user.clear(name);
    await user.type(name, "uplink{Enter}");
    await waitFor(async () =>
      expect(await flow()).toContain('"mission/uplink"'),
    );

    await user.click(
      viewRow("quadcopter.hcl").getByRole("button", { name: "Rename" }),
    );
    await waitFor(() => expect(dialogState.current?.kind).toBe("prompt"));
    dialogState.answer("quad");
    await waitFor(async () =>
      expect(await flow()).toContain('view        = "quad"'),
    );
    await expect(await flow()).not.toContain('"quadcopter"');
    await waitFor(async () =>
      expect(await project.read("views/quad.hcl")).toContain('view "quad"'),
    );

    await user.click(canvasOf(canvasElement));
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () =>
      expect(await project.read("views/quadcopter.hcl")).toContain(
        'view "quadcopter"',
      ),
    );
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () => expect(await flow()).toBe(original));
  },
};

/** Deleting a view or a connection first lists the Flow steps that use it;
 * cancelled, the Flow stays as it is. Deleting a view that is not open
 * leaves the open one as it is. */
export const DeletesListTheSteps: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, flow, viewRow } = await open(canvasElement);
    const original = await flow();

    await user.click(
      viewRow("quadcopter.hcl").getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(dialogState.current?.kind).toBe("confirm"));
    const request = dialogState.current;
    await expect(
      request !== null && "details" in request ? request.details?.items : [],
    ).toEqual([
      "Drone mission signal check: The receiver commands the flight controller",
      "Drone mission signal check: The flight controller drives the ESC",
    ]);
    dialogState.answer(false);

    await user.click(
      within(await page.findByTestId("connection-row-drone-control")).getByRole(
        "button",
        { name: "Delete connection drone-control" },
      ),
    );
    const steps = await page.findByTestId("delete-connection-flow-steps");
    await expect(
      within(steps)
        .getAllByRole("listitem")
        .map((item) => item.textContent.trim()),
    ).toEqual([
      "Drone mission signal check: The operator sends a control command",
    ]);
    await user.keyboard("{Escape}");
    await expect(await flow()).toBe(original);

    // Another view deleted, the open one stays open.
    await user.click(
      viewRow("power-paths.hcl").getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(dialogState.current?.kind).toBe("confirm"));
    dialogState.answer(true);
    await waitFor(() =>
      expect(
        within(page.getByTestId("modeling-pane-left")).queryByRole("button", {
          name: "power-paths.hcl",
          exact: true,
        }),
      ).toBeNull(),
    );
    await expect(
      within(page.getByTestId("modeling-pane-left")).getByRole("button", {
        name: "mission.hcl",
        exact: true,
      }),
    ).toHaveAttribute("aria-current", "true");
    await expect(canvasTexts(canvasElement)).toContain("drone-control");
  },
};
