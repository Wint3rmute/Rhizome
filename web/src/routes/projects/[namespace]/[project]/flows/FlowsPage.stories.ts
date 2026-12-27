import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import init from "rhizome";
import type { Project } from "../../../../../vfs/types";
import { projectSlug } from "../../../../../vfs/slug";
import { localProjectId } from "../../../../../vfs/projectId";
import {
  createProjectWithFiles,
  projectStore,
} from "../../../../../ProjectState.svelte";
import { get_example_projects } from "../../../../../rhizome_wasm_wrapper";
import { isProjectSource } from "../../../../../vfs/compile";
import AppContentShell from "../../../../../components/AppContentShell.svelte";
import FlowWorkspace from "./FlowWorkspace.svelte";

// The Flows page (proposal 0008): a project without Flows, a Flow playing
// beside the list, and edit mode with its two panes and dialogs, on the drone example plus a second Flow
// whose step names a connection the view's system does not have.

const PROJECT_NAME = "Flows story";
// A project's id is `local/` plus the slug of its name (see vfs/projectId),
// derived synchronously because the meta args below need it.
const PROJECT_ID = localProjectId(projectSlug(PROJECT_NAME));

const BROKEN_FLOW = `flow {
  full_name = "Projected control link"

  step "projected" {
    full_name   = "One route between drone and ground station"
    view        = "mission-projected"
    description = "The control link drawn between the **visible** ancestors."

    highlight {
      connections = ["mission/drone-control", "mission/no-such-link"]
    }
  }
}
`;

async function ensureFlowsProject(): Promise<Project> {
  await init();
  const existing = await projectStore.listProjects();
  const found = existing.find((p) => p.id === PROJECT_ID);
  if (found) return found;
  const drone = get_example_projects().find((e) => e.id === "drone");
  const files = (drone?.files ?? [])
    .filter((file) => isProjectSource(file.path))
    .map((file) => ({ path: file.path, content: file.content }));
  return createProjectWithFiles(PROJECT_NAME, [
    ...files,
    { path: "flows/projected-check.hcl", content: BROKEN_FLOW },
  ]);
}

// Separate projects, so the other stories' lists stay as they are.
const BROKEN_PROJECT_NAME = "Flows broken story";
const EMPTY_PROJECT_NAME = "Flows empty story";

/** Creates the project `name`, unless an earlier story did. */
async function ensureSmallProject(
  name: string,
  flows: { path: string; content: string }[],
): Promise<Project> {
  await init();
  const id = localProjectId(projectSlug(name));
  const existing = await projectStore.listProjects();
  const found = existing.find((p) => p.id === id);
  if (found) return found;
  return createProjectWithFiles(name, [
    { path: "main.hcl", content: 'system "mission" {}\n' },
    ...flows,
  ]);
}

const meta = {
  title: "Pages/Flows",
  component: FlowWorkspace,
  parameters: { layout: "fullscreen" },
  args: {
    projectId: PROJECT_ID,
    flowLabel: "mission-signal-check",
    mode: "play",
    stepLabel: undefined,
    search: "",
    onNavigate: fn(),
    onExit: fn(),
  },
  loaders: [ensureFlowsProject],
  decorators: [() => ({ Component: AppContentShell })],
} satisfies Meta<typeof FlowWorkspace>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A Flow file that does not parse is listed with an error badge, and
 * opening it explains that it has to be fixed in the Code page. */
export const BrokenFlow: Story = {
  args: {
    projectId: localProjectId(projectSlug(BROKEN_PROJECT_NAME)),
    flowLabel: "launch-checklist",
  },
  loaders: [
    () =>
      ensureSmallProject(BROKEN_PROJECT_NAME, [
        {
          path: "flows/launch-checklist.hcl",
          content: 'flow {\n  step "x" {\n',
        },
      ]),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId("flow-card-broken")).toBeVisible();
    await expect(await canvas.findByTestId("flow-broken")).toHaveTextContent(
      "launch-checklist has syntax errors",
    );
    await expect(
      canvas.getByRole("link", { name: "Open in Code page" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("flows%2Flaunch-checklist.hcl"),
    );
  },
};

/** A project without Flows says what they are for, and opens none. */
export const Empty: Story = {
  args: {
    projectId: localProjectId(projectSlug(EMPTY_PROJECT_NAME)),
    flowLabel: undefined,
  },
  loaders: [() => ensureSmallProject(EMPTY_PROJECT_NAME, [])],
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: "No Flows yet" }),
    ).toBeVisible();
    await expect(args.onNavigate).not.toHaveBeenCalled();
  },
};

/** Searching the list narrows it. */
export const ListSearch: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("link", { name: /Projected control link/ });
    await userEvent.type(canvas.getByLabelText("Search Flows"), "projected");
    await expect(
      canvas.queryByRole("link", { name: /Drone mission signal check/ }),
    ).toBeNull();
    await expect(
      canvas.getByRole("link", { name: /Projected control link/ }),
    ).toBeVisible();
  },
};

/** A Flow playing: the list stays on the left, Edit is on the step card. */
export const Playing: Story = {
  args: {
    flowLabel: "mission-signal-check",
    stepLabel: "sensor-input",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByTestId("flow-step-title"),
    ).toHaveTextContent("The MCU reads the sensors");
    await expect(canvas.getByRole("link", { name: "Edit" })).toBeVisible();
  },
};

/** Edit mode: steps on the left, editable step card, highlights on the right. */
/** Resting the pointer on a component opens its documentation, in the
 * popup shell shared with comment threads, joined to the cursor by a line. */
export const DocumentationPopup: Story = {
  args: {
    flowLabel: "mission-signal-check",
    stepLabel: "sensor-input",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByTestId("flow-step-title");
    await expect(canvas.getByTestId("flow-docs-toggle")).toBeChecked();
    const node = await waitFor(() => {
      const box = canvasElement.querySelector(
        '[data-testid="diagram-node"][data-node-id$="flight-controller"]',
      );
      if (!box) throw new Error("flight-controller not drawn yet");
      return box;
    });
    // Rest the pointer on the component, right of the step card.
    const rect = node.getBoundingClientRect();
    const at = {
      bubbles: true,
      clientX: rect.left + rect.width * 0.75,
      clientY: rect.top + rect.height * 0.75,
    };
    node.dispatchEvent(new MouseEvent("mouseenter", at));
    node.dispatchEvent(new MouseEvent("mousemove", at));
    const popup = await canvas.findByTestId(
      "component-doc-tooltip",
      {},
      { timeout: 3000 },
    );
    await expect(popup).toHaveTextContent("Main flight computer");
  },
};

/** Documentation stays in the browser. Cinematic mode is a playback control. */
export const SidebarToggles: Story = {
  args: {
    flowLabel: "mission-signal-check",
    stepLabel: "sensor-input",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByTestId("flow-step-title");
    const toggles = canvas.getByTestId("flow-toggles");
    await expect(within(toggles).getByTestId("flow-docs-toggle")).toBeChecked();
    const cinematic = canvas.getByTestId("toolbar-cinematic-toggle");
    await expect(cinematic).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(cinematic);
    await expect(cinematic).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => {
      if (!canvasElement.querySelector(".diagram-cinematic")) {
        throw new Error("view not tilted yet");
      }
    });
    // The tilted view is clipped to the stage, so the sidebar stays on top.
    const tilted = canvasElement.querySelector(".diagram-cinematic");
    await expect(tilted?.closest(".overflow-hidden")).not.toBeNull();
    // The switch is app-wide and remembered: leave it off for other stories.
    await userEvent.click(cinematic);
    await expect(cinematic).toHaveAttribute("aria-pressed", "false");
  },
};

export const Editing: Story = {
  args: {
    flowLabel: "mission-signal-check",
    mode: "edit",
    stepLabel: "sensor-input",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByLabelText("Step title")).toHaveValue(
      "The MCU reads the sensors",
    );
    await expect(
      within(canvas.getByTestId("flow-editor-highlights")).getAllByRole(
        "checkbox",
      ),
    ).toHaveLength(5);
  },
};

/** A highlight the view's system does not have is listed with its reason. */
export const EditingBrokenReference: Story = {
  args: {
    flowLabel: "projected-check",
    mode: "edit",
    stepLabel: "projected",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const pane = await canvas.findByTestId("flow-highlight-pane");
    await expect(
      await within(pane).findByText("does not exist in this view's system"),
    ).toBeVisible();
  },
};

/** The highlight search lists what the view's system holds. */
export const HighlightSearch: Story = {
  args: {
    flowLabel: "mission-signal-check",
    mode: "edit",
    stepLabel: "sensor-input",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(
      await canvas.findByLabelText("Search instances and connections"),
      "flight-controller/i",
    );
    const results = await canvas.findByTestId("flow-highlight-results");
    await expect(
      within(results).getByLabelText("mission/drone/flight-controller/imu"),
    ).toBeChecked();
  },
};

/** Change view opens with its search focused and every view listed;
 * typing narrows the list. */
export const ChangeViewDialog: Story = {
  args: {
    flowLabel: "mission-signal-check",
    mode: "edit",
    stepLabel: "control-link",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Change view" }),
    );
    const dialog = within(await canvas.findByTestId("flow-view-picker"));
    const search = dialog.getByRole("combobox", { name: "Search views" });
    await waitFor(() => expect(search).toHaveFocus());
    await userEvent.keyboard("mission");
    const list = within(
      await within(document.body).findByTestId("flow-view-options"),
    );
    await waitFor(() =>
      expect(
        list
          .getAllByRole("option")
          .map((o) => o.textContent.replace(/\s+/g, " ").trim()),
      ).toEqual(["mission current", "mission-projected"]),
    );
  },
};

/** Each Flow in the list has a ⋯ menu with Copy link and Delete. */
export const FlowMenu: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = within(await canvas.findByTestId("flow-list"));
    await userEvent.click(
      await list.findByRole("button", {
        name: "More for Drone mission signal check",
      }),
    );
    const [menu] = list.getAllByTestId("flow-menu");
    if (!menu) throw new Error("no Flow menu");
    await waitFor(() => expect(menu).toBeVisible());
    await expect(
      within(menu).getByRole("button", { name: "Delete" }),
    ).toBeVisible();
  },
};

/** New Flow asks for a name and the first view. */
export const NewFlowDialog: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "New Flow" }),
    );
    const dialog = within(await canvas.findByTestId("new-flow-modal"));
    await waitFor(() =>
      expect(dialog.getByLabelText(/First view/)).toBeVisible(),
    );
  },
};
