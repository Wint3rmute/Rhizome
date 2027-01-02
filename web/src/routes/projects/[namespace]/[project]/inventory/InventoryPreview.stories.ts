import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import Inventory from "./Inventory.svelte";
import { inventoryPanes } from "./panes";

// The diagram preview in Inventory: a small toolbar, a click on a box opens
// its definition, and the preview stays usable with the panels around it at
// any width.
const project = storyProject("Inventory preview", {
  "main.hcl": `protocol "analog-video" {}

component "mcu" {
  leaf = true
}

component "fc" {
  instance "mcu" { source = "mcu" }
}

system "main" {
  instance "fc" { source = "fc" }
}
`,
  "views/main.hcl": `view "main" {
  system = "main"
  node "main/fc" {
    x = 100
    y = 100
    width = 300
    height = 200
  }
  node "main/fc/mcu" {
    x = 160
    y = 160
    width = 160
    height = 100
  }
}
`,
  "views/fc.hcl": `view "fc" {
  system = "main"
  node "main/fc" {
    x = 100
    y = 100
    width = 300
    height = 200
  }
  node "main/fc/mcu" {
    x = 160
    y = 160
    width = 160
    height = 100
  }
}
`,
});

const goto = fn();

const meta = {
  title: "Pages/Inventory/Preview",
  component: Inventory,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto } },
  },
  tags: ["no-vrt"],
  args: { projectId: project.id, requestedLabel: "main" },
  loaders: [
    () => {
      goto.mockClear();
      inventoryPanes.forget();
      localStorage.removeItem("DIAGRAM_DIAGNOSTIC_BADGES");
      return project.seed();
    },
  ],
} satisfies Meta<typeof Inventory>;

export default meta;
type Story = StoryObj<typeof meta>;

function viewport(width: number, height: number) {
  return {
    viewport: {
      defaultViewport: "story",
      viewports: {
        story: {
          name: "Story",
          styles: {
            width: `${String(width)}px`,
            height: `${String(height)}px`,
          },
        },
      },
    },
  };
}

async function open(canvasElement: HTMLElement) {
  const page = within(canvasElement);
  const user = userEvent.setup();
  const diagram = within(await page.findByTestId("inventory-diagram"));
  return { page, user, diagram };
}

/** Zoom to fill, grid, and diagnostics only: the preview edits nothing. */
export const Toolbar: Story = {
  parameters: viewport(1280, 900),
  play: async ({ canvasElement }) => {
    const { user, diagram } = await open(canvasElement);
    const toolbar = within(await diagram.findByTestId("diagram-toolbar"));
    await expect(
      toolbar.getByRole("button", { name: "Zoom to fill" }),
    ).toBeVisible();
    await expect(toolbar.queryByRole("button", { name: /Snap/ })).toBeNull();
    await expect(toolbar.queryByLabelText("Snap grid size")).toBeNull();
    await expect(
      toolbar.queryByRole("button", { name: "Auto layout" }),
    ).toBeNull();

    // Even with both sidebars open at 1280px (diagram pane < 720px wide),
    // the minimal toolbar keeps its shortcut hints visible.
    await expect(toolbar.getByText("G")).toBeVisible();
    await expect(toolbar.getByText("F")).toBeVisible();

    const grid = () => diagram.queryByTestId("diagram-grid");
    await waitFor(() => expect(grid()).toBeVisible());
    await user.click(
      toolbar.getByRole("button", { name: "Grid", pressed: true }),
    );
    await waitFor(() => expect(grid()?.checkVisibility() ?? false).toBe(false));
    await user.click(
      toolbar.getByRole("button", { name: "Grid", pressed: false }),
    );
    await waitFor(() => expect(grid()).toBeVisible());

    const badges = () =>
      diagram.queryAllByTestId("diagram-diagnostic-indicator");
    await waitFor(() => expect(badges().length).toBeGreaterThan(0));
    await user.click(
      toolbar.getByRole("button", { name: "Diagnostics", pressed: true }),
    );
    await waitFor(() => expect(badges()).toHaveLength(0));
    await user.click(
      toolbar.getByRole("button", { name: "Diagnostics", pressed: false }),
    );
    await waitFor(() => expect(badges().length).toBeGreaterThan(0));

    // Pressing G toggles the grid just like on Modeling.
    await user.keyboard("g");
    await waitFor(() => expect(grid()?.checkVisibility() ?? false).toBe(false));
    await user.keyboard("g");
    await waitFor(() => expect(grid()).toBeVisible());

    // Pressing F invokes zoom-to-fill without error.
    await user.keyboard("f");
    await expect(
      toolbar.getByRole("button", { name: "Zoom to fill" }),
    ).toHaveAttribute("aria-keyshortcuts", "f");
    await expect(toolbar.getByRole("button", { name: "Grid" })).toHaveAttribute(
      "aria-keyshortcuts",
      "g",
    );
  },
};

/** A click on a part opens the definition it comes from, in the address
 * too. */
export const ClickOpensTheDefinition: Story = {
  args: { requestedLabel: "fc" },
  play: async ({ canvasElement }) => {
    const { page, user, diagram } = await open(canvasElement);
    await user.click(
      await diagram.findByRole("link", { name: "mcu, open in inventory" }),
    );
    await waitFor(() =>
      expect(String(goto.mock.lastCall?.[0])).toMatch(/\/inventory\/mcu$/),
    );
    const card = page
      .getAllByTestId("inventory-card")
      .find((c) => /\bmcu\b/.test(c.textContent));
    await expect(card).toHaveAttribute("aria-pressed", "true");
    await expect(
      await page.findByTestId("inventory-empty-diagram"),
    ).toBeVisible();
  },
};

/** The Viewer's switch is in the browser, not on the toolbar, and only
 * where there is a diagram; Protocols work with the details hidden. */
export const ProtocolsWithoutDetails: Story = {
  parameters: viewport(1280, 900),
  play: async ({ canvasElement }) => {
    const { page, user } = await open(canvasElement);
    const browser = within(page.getByTestId("inventory-pane-left"));
    await expect(browser.getByTestId("viewer-cinematic-toggle")).toBeVisible();
    await expect(
      within(page.getByTestId("diagram-toolbar")).queryByRole("button", {
        name: /Cinematic/,
      }),
    ).toBeNull();
    await user.click(page.getByRole("button", { name: "Hide Details" }));
    await user.click(page.getByRole("tab", { name: "Protocols" }));
    await expect(browser.queryByTestId("viewer-cinematic-toggle")).toBeNull();
    await user.click(browser.getAllByText("analog-video")[0] as Element);
    await expect(await page.findByTestId("protocol-detail-pane")).toBeVisible();
  },
};

/** At a tablet's width the details make way, and the preview keeps room. */
export const TabletWidth: Story = {
  parameters: viewport(768, 900),
  play: async ({ canvasElement }) => {
    const { page } = await open(canvasElement);
    await waitFor(() =>
      expect(page.getByTestId("inventory-pane-right").checkVisibility()).toBe(
        false,
      ),
    );
    await expect(
      page.getByTestId("inventory-diagram").getBoundingClientRect().width,
    ).toBeGreaterThan(360);
  },
};

/** On a phone, picking a protocol in the browser closes it and shows the
 * protocol. */
export const PhoneWidth: Story = {
  parameters: viewport(390, 844),
  play: async ({ canvasElement }) => {
    const { page, user } = await open(canvasElement);
    await user.click(
      page.getByRole("button", { name: "Show Inventory Browser" }),
    );
    await user.click(page.getByRole("tab", { name: "Protocols" }));
    await user.click(
      within(page.getByTestId("inventory-pane-left")).getAllByText(
        "analog-video",
      )[0] as Element,
    );
    await waitFor(() =>
      expect(page.getByTestId("inventory-pane-left").checkVisibility()).toBe(
        false,
      ),
    );
    const pane = page.getByTestId("protocol-detail-pane");
    await expect(pane).toBeVisible();
    const box = pane.getBoundingClientRect();
    await expect(box.left).toBeGreaterThanOrEqual(0);
    await expect(box.right).toBeLessThanOrEqual(window.innerWidth + 1);
  },
};
