import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import init from "rhizome";
import type { Project } from "../../../../../vfs/types";
import { projectSlug } from "../../../../../vfs/slug";
import { localProjectId } from "../../../../../vfs/projectId";
import {
  createProjectWithMainFile,
  projectStore,
} from "../../../../../ProjectState.svelte";
import {
  nodeOrigin,
  noteGroup,
  noteHitBox,
  pinCanvasSize,
  placeCheckbox,
  placedNode,
} from "./diagramStoryCanvas";
import { storyProject } from "../../../../../storyProject";
import DiagramPage from "./ModelingPage.svelte";
import { modelingPanes } from "./panes";

// The arrow keys move the selection one step (the active snap grid) per
// press, rigidly across a multi-selection. A screenshot cannot show *where*
// something is, so these stories opt out of VRT (`no-vrt`) and assert world
// positions instead — read straight off the node's transform (and the note's
// text anchor), so no view math can blur the comparison.
//
// Deterministic project id so the meta args can be built synchronously at
// module scope while the async seeding runs lazily from loaders (same
// reasoning as DiagramPage.stories.ts).
const PROJECT_NAME = "Arrow nudge story";
// A project's id is `local/` plus the slug of its name (see vfs/projectId), so
// a story derives its fixture id the same way the app does — synchronously,
// because the meta args below need it at module scope.
const PROJECT_ID = localProjectId(projectSlug(PROJECT_NAME));

/** The default snap grid — one arrow press, in world units. */
const STEP = 10;

const DEMO_HCL = `project {
  name    = "arrow-nudge"
  version = "0.1.0"
}

component "alpha" {
  leaf = true
}

component "beta" {
  leaf = true
}

system "demo" {
  full_name = "Demo system"
  instance "alpha" {
    source = "alpha"
  }
  instance "beta" {
    source = "beta"
  }
}
`;

// Recreate from scratch every run: the page seeds a diagram file on load, so
// an existing project can't be trusted to still match the fixture.
async function ensureProject(): Promise<Project> {
  await init();
  // A panes story may have persisted a hidden/resized panel — reset so
  // every story opens the default workspace.
  modelingPanes.forget();
  const existing = await projectStore.listProjects();
  const stale = existing.find((candidate) => candidate.id === PROJECT_ID);
  if (stale !== undefined) {
    await projectStore.deleteProject(stale.id);
  }
  return await createProjectWithMainFile(PROJECT_NAME, DEMO_HCL);
}

const meta = {
  title: "Pages/Diagrams/Arrow Key Nudge",
  component: DiagramPage,
  parameters: {
    layout: "fullscreen",
  },
  tags: ["no-vrt"],
  args: {
    projectId: PROJECT_ID,
  },
  loaders: [ensureProject],
} satisfies Meta<typeof DiagramPage>;

export default meta;
type Story = StoryObj<typeof meta>;

// Places a component on the canvas through the sidebar's checkbox (the mouse
// path a user takes first) and selects it with a plain click.
async function placeAndSelect(
  canvasElement: HTMLElement,
  label: string,
): Promise<SVGGElement> {
  await userEvent.click(placeCheckbox(canvasElement, label));
  const node = placedNode(canvasElement, label);
  await userEvent.click(node);
  await expect(
    within(canvasElement).getByTestId("node-inspector"),
  ).toBeInTheDocument();
  return node;
}

// A checkbox-placed node lands on the raw viewport center, i.e. off-grid, and
// a nudge snaps it to the grid as it moves (the same thing a snapped drag
// does) — so the expected position is the grid line, not where it started.
const onGrid = (value: number) => Math.round(value / STEP) * STEP;

export const SingleNode: Story = {
  play: async ({ canvasElement }) => {
    await pinCanvasSize(canvasElement);
    const node = await placeAndSelect(canvasElement, "alpha");
    const start = nodeOrigin(node);

    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard("{ArrowDown}");

    const moved = nodeOrigin(node);
    // Two steps right, one down, on the default 10-unit snap grid — counted
    // from the grid the first press pulled the node onto.
    await expect(moved.x - onGrid(start.x)).toBe(2 * STEP);
    await expect(moved.y - onGrid(start.y)).toBe(STEP);
  },
};

export const MultiSelectionMovesRigidly: Story = {
  play: async ({ canvasElement }) => {
    const scoped = within(canvasElement);
    await pinCanvasSize(canvasElement);
    // Two siblings (a child's moves are clamped to its parent instead). They
    // land on the same spot — the viewport center — which is fine: user-event
    // dispatches straight at the element it is given, so each node can still
    // be selected on its own.
    const alpha = await placeAndSelect(canvasElement, "alpha");
    await userEvent.click(placeCheckbox(canvasElement, "beta"));
    const beta = placedNode(canvasElement, "beta");

    // Select alpha, then shift-click beta into the same selection. This needs
    // a `setup()` session: user-event's direct API starts each call from a
    // clean keyboard state, so a held modifier would not survive into the
    // click. The modifier is also pressed and released through the *keyboard*
    // API — inside `pointer` it only reaches that call's own pointer state,
    // so it would still be held for the next key (and the page's shortcuts
    // are, correctly, disarmed while a modifier is down).
    const user = userEvent.setup();
    await user.click(alpha);
    await user.keyboard("{Shift>}");
    await user.pointer([{ target: beta }, "[MouseLeft]"]);
    await user.keyboard("{/Shift}");
    await expect(scoped.getByText("2 components selected.")).toBeVisible();

    const alphaStart = nodeOrigin(alpha);
    const betaStart = nodeOrigin(beta);
    await userEvent.keyboard("{ArrowRight}");

    const alphaMoved = nodeOrigin(alpha);
    const betaMoved = nodeOrigin(beta);
    // Counted from the grid the first press pulled each node onto (both were
    // placed on the raw viewport center — see onGrid).
    await expect(alphaMoved.x - onGrid(alphaStart.x)).toBe(STEP);
    await expect(betaMoved.x - onGrid(betaStart.x)).toBe(STEP);
    // Rigid: the same delta for both, so the offset between them is unchanged.
    await expect(
      betaMoved.x - alphaMoved.x - (betaStart.x - alphaStart.x),
    ).toBe(0);
    await expect(
      betaMoved.y - alphaMoved.y - (betaStart.y - alphaStart.y),
    ).toBe(0);
  },
};

// The note on the canvas: the inspector's editor shows the same text, once it
// has loaded.
const NOTE = ["New note", { selector: "tspan" }] as const;

export const SelectedNote: Story = {
  play: async ({ canvasElement }) => {
    const scoped = within(canvasElement);
    await pinCanvasSize(canvasElement);
    // Snapping off: a note spawned at the viewport center starts off-grid,
    // and with snapping on the first press would also pull it onto the grid.
    // Off, the step is a plain 10 units — the documented default interval.
    await userEvent.click(
      await scoped.findByRole("button", { name: "Snap", pressed: true }),
    );
    await userEvent.keyboard("n");

    const note = await scoped.findByText(...NOTE);
    // `N` focuses the note's editor; click the note so the canvas (not a text
    // field) has focus, the way a mouse user would before nudging.
    await userEvent.click(noteHitBox(note));
    // Re-queried every time: the canvas keys its notes by position, so moving
    // one swaps in a brand new <text> and a captured reference would go stale.
    const anchor = () => nodeOrigin(noteGroup(scoped.getByText(...NOTE))).x;

    const start = anchor();
    await userEvent.keyboard("{ArrowRight}");

    await expect(anchor() - start).toBe(STEP);
  },
};

/** A burst of presses is written to the view file twice: at the first press
 * and once the burst is over, not at every press. */
export const BurstWritesTwice: Story = {
  play: async ({ canvasElement }) => {
    await pinCanvasSize(canvasElement);
    await placeAndSelect(canvasElement, "alpha");
    const project = storyProject(PROJECT_NAME, {});
    const xOf = (text: string) =>
      Number(/^\s*x\s*=\s*(-?\d+)/m.exec(text)?.[1]);
    await waitFor(async () =>
      expect(await project.read("views/main.hcl")).toContain('"demo/alpha"'),
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    // The first press also pulls the box onto the grid.
    const start = onGrid(xOf(await project.read("views/main.hcl")));

    const writes = project.writes();
    for (let press = 0; press < 5; press++) {
      await userEvent.keyboard("{ArrowRight}");
    }
    await waitFor(async () =>
      expect(xOf(await project.read("views/main.hcl"))).toBe(start + 5 * STEP),
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    const texts = [...new Set(writes.texts())];
    writes.stop();
    await expect(texts.map(xOf)).toEqual([start + STEP, start + 5 * STEP]);
  },
};
