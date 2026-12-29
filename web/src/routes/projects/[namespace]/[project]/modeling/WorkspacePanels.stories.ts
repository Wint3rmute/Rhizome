import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import {
  canvasOf,
  pinCanvasSize,
  placeCheckbox,
  placedNode,
  rectOf,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";
import { modelingPanes } from "./panes";

// The panels beside the canvas: the browser on the left and the inspector on
// the right follow what is selected, keep their place, and edit the view's
// filter. The view is bound to one system of several.
const project = storyProject("Workspace panels", {
  "main.hcl": `protocol "wire" {}

component "cell" {
  leaf = true
  tags = ["power"]
  port "out" {
    protocol = "wire"
    role     = "provider"
  }
}

component "esc" {
  leaf = true
  tags = ["power"]
  port "in" {
    protocol = "wire"
    role     = "consumer"
  }
}

component "camera" {
  leaf = true
  tags = ["video"]
}

component "vtx" {
  leaf = true
  tags = ["video"]
}

component "sense" {
  leaf = true
  port "out" {
    protocol = "wire"
  }
}

component "mod-a" {
  instance "sen-a" { source = "sense" }
}

component "mod-c" {
  instance "sen-c" { source = "sense" }
}

system "rig" {
  instance "battery" { source = "cell" }
  instance "esc" { source = "esc" }
  instance "camera" { source = "camera" }
  instance "vtx" { source = "vtx" }
  instance "A" { source = "mod-a" }
  instance "C" { source = "mod-c" }
  connection "feed" {
    from = "battery/out"
    to   = "esc/in"
  }
  connection "low-link" {
    from = "A/sen-a/out"
    to   = "C/sen-c/out"
  }
}

system "bench" {
  instance "probe" { source = "sense" }
}
`,
  "views/rig.hcl": `view "rig" {
  system = "rig"
  filter {
    include_tags = ["power"]
  }
  node "rig/battery" {
    x = 200
    y = 200
    width = 160
    height = 100
  }
  node "rig/esc" {
    x = 560
    y = 200
    width = 160
    height = 100
  }
}
`,
  // Opened only by the old link: neither the first view nor one opened before.
  "views/spare.hcl": `view "spare" {
  system = "bench"
}
`,
  "views/bench.hcl": `view "bench" {
  system = "bench"
  node "bench/probe" {
    x = 200
    y = 200
    width = 160
    height = 100
  }
}
`,
});

const goto = fn();

const meta = {
  title: "Pages/Diagrams/Workspace Panels",
  component: ModelingPage,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto } },
  },
  tags: ["no-vrt"],
  args: { projectId: project.id, requestedView: "rig.hcl" },
  loaders: [
    () => {
      goto.mockClear();
      modelingPanes.forget();
      return project.seed();
    },
  ],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Not in the page, or hidden. */
function gone(element: HTMLElement | null): boolean {
  return !(element?.checkVisibility() ?? false);
}

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const browser = within(await page.findByTestId("modeling-pane-left"));
  const inspector = within(page.getByTestId("modeling-pane-right"));
  const tree = () => within(page.getByTestId("model-browser"));
  return {
    page,
    user,
    browser,
    inspector,
    tree,
    /** Clicks an empty spot low on the canvas, clear of the toolbar. */
    clickEmpty: async () => {
      const { x, y, height } = rectOf(canvasOf(canvasElement));
      const point = { clientX: x + 10, clientY: y + height - 10 };
      const target = document.elementFromPoint(point.clientX, point.clientY);
      if (!target) throw new Error("nothing at that spot");
      await user.pointer([{ target, coords: point }, "[MouseLeft]"]);
    },
    filters: () => within(page.getByTestId("view-filters")),
    chips: () =>
      page.queryAllByTestId("tag-chip").map((chip) => chip.textContent.trim()),
    edges: () =>
      canvasElement.querySelectorAll('[data-testid="diagram-edge"]').length,
  };
}

/** The inspector shows what was clicked last, on the canvas or in the tree,
 * while the browser keeps its place. */
export const InspectorFollows: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, browser, inspector, tree } = await open(canvasElement);
    const view = () => browser.queryByRole("button", { name: "rig.hcl" });
    const diagrams = browser.getByText("Diagrams");

    await user.click(diagrams);
    await waitFor(() => expect(gone(view())).toBe(true));
    await expect(browser.getByText("Components")).toBeVisible();
    // A native <details>: the browser opens it by keyboard too, which a
    // synthetic key press can't show.
    await user.click(diagrams);
    await waitFor(() => expect(view()).toBeVisible());

    await user.click(placedNode(canvasElement, "battery"));
    await waitFor(() =>
      expect(page.getByTestId("component-source")).toHaveTextContent(
        "Source: cell",
      ),
    );
    await user.click(tree().getByRole("button", { name: "esc" }));
    await waitFor(() =>
      expect(page.getByTestId("component-source")).toHaveTextContent(
        "Source: esc",
      ),
    );
    await expect(page.getByTestId("node-inspector")).not.toHaveTextContent(
      "cell",
    );
    await expect(view()).toBeVisible();

    await user.click(inspector.getByRole("tab", { name: "View" }));
    await expect(page.getByTestId("view-filters")).toBeVisible();
    browser.getByRole("button", { name: "Inspect connection feed" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(page.getByTestId("connection-inspector")).toBeVisible(),
    );
    await expect(browser.getByLabelText("Show connection feed")).toBeChecked();
    await expect(view()).toBeVisible();
  },
};

/** Hiding the inspector keeps the tab that was open. */
export const InspectorKeepsItsTab: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, inspector, tree } = await open(canvasElement);
    await user.click(tree().getByRole("button", { name: "battery" }));
    await waitFor(() =>
      expect(page.getByTestId("node-inspector")).toBeVisible(),
    );
    await user.click(inspector.getByRole("tab", { name: "View" }));
    await expect(page.getByTestId("view-filters")).toBeVisible();

    await user.click(page.getByRole("button", { name: "Hide Inspector" }));
    await expect(page.getByTestId("modeling-pane-right")).not.toBeVisible();
    const rail = page.getByTestId("modeling-pane-rail-right");
    await expect(getComputedStyle(rail).cursor).toBe("pointer");
    await user.click(rail);
    await expect(page.getByTestId("modeling-pane-right")).toBeVisible();
    await expect(page.getByTestId("view-filters")).toBeVisible();
    await expect(gone(page.queryByTestId("node-inspector"))).toBe(true);

    // A pick in the tree turns the inspector back to the selection.
    await user.click(tree().getByRole("button", { name: "esc" }));
    await waitFor(() =>
      expect(page.getByTestId("component-source")).toHaveTextContent(
        "Source: esc",
      ),
    );
    await expect(page.getByTestId("node-inspector")).toBeVisible();
    // Also a pick of what is already selected, and with the panel hidden.
    await user.click(inspector.getByRole("tab", { name: "View" }));
    await user.click(page.getByRole("button", { name: "Hide Inspector" }));
    await user.click(tree().getByRole("button", { name: "esc" }));
    await waitFor(() =>
      expect(page.getByTestId("modeling-pane-right")).toBeVisible(),
    );
    await expect(page.getByTestId("node-inspector")).toBeVisible();
  },
};

/** Tags edit the view's filter, with undo, and name what it misses. */
export const FilterTags: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, filters, chips } = await open(canvasElement);
    await waitFor(() => expect(chips()).toEqual(["power"]));
    await expect(filters().getByTestId("filter-complete")).toBeVisible();

    const input = filters().getByLabelText("Include tags");
    await user.type(input, "video ");
    await expect(input).toHaveValue("");
    await waitFor(() => expect(chips()).toEqual(["power", "video"]));
    const missing = filters().getByTestId("filter-missing");
    await expect(missing).toHaveTextContent("camera");
    await expect(missing).toHaveTextContent("vtx");
    await project.saves(
      /include_tags\s*=\s*\["power", "video"\]/,
      "views/rig.hcl",
    );

    await user.click(canvasOf(canvasElement));
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(chips()).toEqual(["power"]));
    await expect(filters().getByTestId("filter-complete")).toBeVisible();

    await user.click(
      filters().getByRole("button", { name: "Remove tag power" }),
    );
    await waitFor(() => expect(chips()).toEqual([]));
    await waitFor(async () =>
      expect(await project.read("views/rig.hcl")).not.toContain("filter {"),
    );
    await expect(page.getByTestId("view-filters")).toBeVisible();
  },
};

/** The filter makes way for a selection, and is back once it is cleared. */
export const FilterHidesWhileSelected: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, clickEmpty } = await open(canvasElement);
    await expect(await page.findByTestId("view-filters")).toBeVisible();
    await user.click(placedNode(canvasElement, "battery"));
    await waitFor(() =>
      expect(page.getByTestId("node-inspector")).toBeVisible(),
    );
    await expect(gone(page.queryByTestId("view-filters"))).toBe(true);
    await clickEmpty();
    await waitFor(() => expect(page.getByTestId("view-filters")).toBeVisible());
  },
};

/** A connection inside hidden components is drawn between the boxes that
 * hold them, and says so, until its own ends are placed. */
export const ProjectedBadge: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, tree, edges } = await open(canvasElement);
    const row = await page.findByTestId("connection-row-low-link");
    const box = () => within(row).getByRole("checkbox");
    const badge = () => page.queryByTestId("projected-badge-low-link");
    await expect(box()).not.toBeChecked();
    await expect(badge()).toBeNull();
    await waitFor(() => expect(edges()).toBe(1));

    await user.click(placeCheckbox(canvasElement, "A"));
    await user.click(placeCheckbox(canvasElement, "C"));
    await waitFor(() => expect(badge()).toHaveTextContent("Projected"));
    await expect(badge()).toHaveAttribute(
      "title",
      "Projected connection — its real endpoints are hidden inside the shown components. Place them to see the actual connection.",
    );
    await expect(box()).toBeChecked();
    await expect(box()).toBeEnabled();
    await waitFor(() => expect(edges()).toBe(2));

    await user.click(tree().getByRole("button", { name: "Expand all" }));
    await user.click(placeCheckbox(canvasElement, "sen-a"));
    await user.click(placeCheckbox(canvasElement, "sen-c"));
    await waitFor(() => expect(badge()).toBeNull());
    await expect(box()).toBeChecked();
    await expect(edges()).toBe(2);
  },
};

/** A view shows its own system only, and offers no second one. */
export const BoundToItsSystem: Story = {
  args: { requestedView: "bench.hcl" },
  play: async ({ canvasElement }) => {
    const { page, tree } = await open(canvasElement);
    await waitFor(() =>
      expect(page.getByTestId("diagram-system-label")).toHaveTextContent(
        "System: bench",
      ),
    );
    await expect(tree().getByRole("button", { name: "probe" })).toBeVisible();
    await expect(tree().queryByText("battery")).toBeNull();
    await expect(tree().queryByText("rig")).toBeNull();
    await expect(
      within(page.getByTestId("diagram-toolbar")).queryByRole("button", {
        name: "+ System",
      }),
    ).toBeNull();
  },
};

/** A link from before views were in the path still opens its view, and the
 * address is rewritten to the path. */
export const OldLink: Story = {
  args: { requestedView: "" },
  parameters: {
    sveltekit_experimental: {
      state: {
        page: {
          url: new URL("http://localhost/?diagram=views%2Fspare.hcl"),
        },
      },
    },
  },
  play: async ({ canvasElement }) => {
    const { page } = await open(canvasElement);
    await waitFor(() =>
      expect(String(goto.mock.lastCall?.[0])).toMatch(
        /\/modeling\/spare\.hcl$/,
      ),
    );
    await expect(goto.mock.lastCall?.[1]).toMatchObject({ replace: true });
    await waitFor(() =>
      expect(
        within(page.getByTestId("modeling-pane-left")).getByRole("button", {
          name: "spare.hcl",
        }),
      ).toHaveAttribute("aria-current", "true"),
    );
  },
};
