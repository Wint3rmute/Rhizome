import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import {
  getCinematicEnabled,
  setCinematicEnabled,
} from "../../../../../CinematicState.svelte";
import { get_example_projects } from "../../../../../rhizome_wasm_wrapper";
import { storyProject } from "../../../../../storyProject";
import Overview from "./Overview.svelte";

// The Overview page of the drone example: the gallery steps through its
// views and links to one in Modeling, the tree opens Inventory. An empty
// project is offered Modeling for a first view.
const drone = storyProject(
  "Overview drone",
  Object.fromEntries(
    (get_example_projects().find((e) => e.id === "drone")?.files ?? []).map(
      (file) => [file.path, file.content],
    ),
  ),
);
const empty = storyProject("Overview empty", {
  "main.hcl": 'system "main" {\n  full_name = "Main system"\n}\n',
});

const goto = fn(() => Promise.resolve());

const meta = {
  title: "Pages/Overview",
  component: Overview,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto } },
  },
  tags: ["no-vrt"],
  args: { projectId: drone.id },
  loaders: [
    () => {
      goto.mockClear();
      return drone.seed();
    },
  ],
} satisfies Meta<typeof Overview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const GalleryStepsThroughTheViews: Story = {
  // The tilt switch is app-wide: leave it as it was found.
  beforeEach: () => {
    const was = getCinematicEnabled();
    return () => {
      setCinematicEnabled(was);
    };
  },
  play: async ({ canvasElement }) => {
    const user = userEvent.setup();
    const gallery = within(
      await within(canvasElement).findByTestId("overview-gallery"),
    );
    const card = canvasElement.querySelector<HTMLElement>(
      '[data-testid="overview-gallery"]',
    );
    const counter = await gallery.findByTestId("gallery-counter");
    const name = () => gallery.getByTestId("gallery-view-name").textContent;
    await waitFor(() => expect(counter.textContent).toMatch(/^1 \/ \d+$/));
    const total = Number(counter.textContent.split("/")[1]?.trim());
    await expect(total).toBeGreaterThan(1);
    const first = name();
    const stage = () => card?.querySelector("svg.diagram-stage");
    await waitFor(() => expect(stage()).not.toBeNull());
    await expect(card?.querySelector("svg.diagram-cinematic")).toBeNull();

    setCinematicEnabled(false);
    const cinematic = gallery.getByRole("button", { name: "Cinematic mode" });
    await user.click(cinematic);
    await waitFor(() =>
      expect(card?.querySelector("svg.diagram-cinematic")).not.toBeNull(),
    );
    await user.click(cinematic);
    await waitFor(() =>
      expect(card?.querySelector("svg.diagram-cinematic")).toBeNull(),
    );

    const grid = gallery.getByRole("button", { name: "Grid" });
    await expect(grid).toHaveAttribute("aria-pressed", "true");
    await expect(gallery.getByTestId("diagram-grid")).toBeInTheDocument();
    await user.click(grid);
    await expect(grid).toHaveAttribute("aria-pressed", "false");
    await expect(gallery.queryByTestId("diagram-grid")).toBeNull();
    await user.click(grid);
    await expect(gallery.getByTestId("diagram-grid")).toBeInTheDocument();

    const maximize = gallery.getByTestId("gallery-maximize");
    await expect(maximize).not.toHaveClass("btn-primary");
    await user.click(maximize);
    await expect(maximize).toHaveClass("btn-primary");
    const box = card?.getBoundingClientRect();
    await expect(box?.width).toBe(window.innerWidth);
    await expect(box?.height).toBe(window.innerHeight);
    await user.keyboard("{Escape}");
    await expect(
      gallery.getByRole("button", { name: "Full screen" }),
    ).toBeVisible();

    await user.click(gallery.getByRole("button", { name: "Next view" }));
    await expect(counter).toHaveTextContent(`2 / ${String(total)}`);
    await expect(name()).not.toBe(first);
    await user.click(gallery.getByRole("button", { name: "Previous view" }));
    await expect(counter).toHaveTextContent(`1 / ${String(total)}`);
    await expect(name()).toBe(first);
    await user.click(gallery.getByRole("button", { name: "Previous view" }));
    await expect(counter).toHaveTextContent(
      `${String(total)} / ${String(total)}`,
    );
    await user.keyboard("{ArrowRight}");
    await expect(counter).toHaveTextContent(`1 / ${String(total)}`);

    await user.click(gallery.getByRole("button", { name: "Pause gallery" }));
    await expect(
      gallery.getByRole("button", { name: "Play gallery" }),
    ).toBeVisible();
    await expect(
      gallery.getByTestId("gallery-open-view").getAttribute("href"),
    ).toMatch(new RegExp(`/projects/.+/modeling/${first}(\\.hcl)?$`));
  },
};

export const TreeOpensInventory: Story = {
  play: async ({ canvasElement }) => {
    const tree = within(
      await within(canvasElement).findByTestId("overview-component-tree"),
    );
    await expect(
      await tree.findByRole("button", { name: "quadcopter" }),
    ).toBeVisible();
    await expect(
      tree.getAllByRole("button", { name: "flight-controller" })[0],
    ).toBeVisible();
    await expect(tree.getAllByRole("button", { name: "battery" })).toHaveLength(
      2,
    );
    const definitions = tree
      .getByRole("button", { name: "Definitions" })
      .closest("li");
    if (!definitions) throw new Error("no Definitions row");
    await userEvent.click(
      within(definitions).getAllByRole("button", { name: "Expand" })[0] ??
        definitions,
    );
    await waitFor(() =>
      expect(
        tree.getAllByRole("button", { name: "battery" }).length,
      ).toBeGreaterThan(2),
    );
    const controller = tree.getAllByRole("button", {
      name: "flight-controller",
    })[0];
    if (!controller) throw new Error("no flight-controller row");
    await userEvent.click(controller);
    await expect(goto).toHaveBeenCalledWith(
      expect.stringMatching(/\/projects\/.+\/inventory\/flight-controller$/),
    );
  },
};

export const EmptyProjectOffersModeling: Story = {
  args: { projectId: empty.id },
  loaders: [() => empty.seed()],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const offer = await canvas.findByTestId("gallery-empty");
    await expect(
      within(offer).getByRole("link", { name: "Open Modeling" }),
    ).toHaveAttribute("href", expect.stringMatching(/\/modeling\/?$/));
  },
};
