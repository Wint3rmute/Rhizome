import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import Inventory from "./Inventory.svelte";
import { inventoryPanes } from "./panes";

// Renaming a definition or a system in Inventory: asked first, then the
// model, the views that are not open and the documentation follow, and one
// undo puts all of it back.
const MODEL = `component "box" {
  leaf = true
  port "x" {}
  port "y" {}
}

component "pair" {
  instance "l" { source = "box" }
}

system "home" {
  instance "a" { source = "box" }
  instance "b" { source = "box" }
  instance "p" { source = "pair" }

  connection "link" {
    from = "/home/a/x"
    to = "/home/b/y"
  }
}

system "away" {
}
`;

const HOME_VIEW = `view "home" {
  system = "home"

  node "home/a" {
    x = 10
    y = 20
  }
}
`;

const OTHER_VIEW = `view "other" {
  system = "home"

  node "box" {
    x = 300
    y = 100
  }

  node "home/p" {
    x = 200
    y = 100
  }
}
`;

const project = storyProject("Inventory renames", {
  "main.hcl": MODEL,
  "views/home.hcl": HOME_VIEW,
  "views/other.hcl": OTHER_VIEW,
  "docs/box.md": "# Box\n\nA box.\n",
});

const goto = fn();

const meta = {
  title: "Pages/Inventory/Renames",
  component: Inventory,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto } },
  },
  tags: ["no-vrt"],
  args: { projectId: project.id },
  loaders: [
    () => {
      goto.mockClear();
      inventoryPanes.forget();
      return project.seed();
    },
  ],
} satisfies Meta<typeof Inventory>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement, label: string) {
  const page = within(canvasElement);
  const body = within(canvasElement.ownerDocument.body);
  const user = userEvent.setup();
  await page.findByLabelText(label);
  // The header is drawn afresh for a renamed entity: query it each time.
  const name = () => page.getByLabelText(label);
  return {
    page,
    body,
    user,
    name,
    went: () => String(goto.mock.lastCall?.[0] ?? ""),
    /** Types a new name into the header and presses Enter. */
    rename: async (to: string) => {
      await user.clear(name());
      await user.type(name(), `${to}{Enter}`);
    },
    undo: () => user.keyboard("{Control>}z{/Control}"),
  };
}

/** A definition: sources, a view that is not open and its documentation
 * follow, and one undo puts them back. */
export const Definition: Story = {
  args: { requestedLabel: "box" },
  play: async ({ canvasElement }) => {
    const { page, body, user, name, went, rename, undo } = await open(
      canvasElement,
      "Definition name",
    );
    await expect(name()).toHaveValue("box");
    await rename("cube");
    await expect(
      await body.findByTestId("rename-definition-placements"),
    ).toHaveTextContent("home/a");
    await expect(body.getByTestId("rename-docs")).toHaveTextContent(
      "docs/cube.md",
    );
    await user.click(body.getByRole("button", { name: "Cancel" }));
    await expect(name()).toHaveValue("box");
    await expect(await project.read("main.hcl")).toBe(MODEL);

    await rename("cube");
    await waitFor(() =>
      expect(body.getByTestId("rename-confirm")).toHaveFocus(),
    );
    await user.keyboard("{Enter}");
    await waitFor(() => expect(name()).toHaveValue("cube"));
    await waitFor(() => expect(went()).toMatch(/\/inventory\/cube$/));
    await waitFor(async () =>
      expect(await project.read("main.hcl")).toContain('component "cube"'),
    );
    const hcl = await project.read("main.hcl");
    await expect(hcl).toContain('source = "cube"');
    await expect(hcl).not.toContain('"box"');
    await waitFor(async () =>
      expect(await project.read("views/other.hcl")).toContain('node "cube"'),
    );
    await expect(await project.read("views/other.hcl")).toContain(
      'node "home/p"',
    );
    await expect(await project.read("docs/cube.md")).toContain("# Box");
    await expect(project.read("docs/box.md")).rejects.toThrow();

    await undo();
    await waitFor(() => expect(name()).toHaveValue("box"));
    await waitFor(() => expect(went()).toMatch(/\/inventory\/box$/));
    await waitFor(async () =>
      expect(await project.read("main.hcl")).toBe(MODEL),
    );
    await waitFor(async () =>
      expect(await project.read("views/other.hcl")).toBe(OTHER_VIEW),
    );
    await expect(await project.read("docs/box.md")).toContain("# Box");
    await expect(project.read("docs/cube.md")).rejects.toThrow();
    await expect(page.queryByTestId("rename-confirm-modal")).toBeNull();
  },
};

/** A system: its connections' paths and the views bound to it follow, the
 * view keeps its own file and name, and one undo puts them back. */
export const System: Story = {
  args: { requestedLabel: "home" },
  play: async ({ canvasElement }) => {
    const { body, user, name, went, rename, undo } = await open(
      canvasElement,
      "System name",
    );
    await expect(name()).toHaveValue("home");
    await rename("house");
    await expect(
      await body.findByTestId("rename-system-components"),
    ).toHaveTextContent("4 placed components");
    await expect(body.getByTestId("rename-default-view")).toHaveTextContent(
      "views/house.hcl",
    );
    await expect(await project.read("main.hcl")).toBe(MODEL);
    await waitFor(() =>
      expect(body.getByTestId("rename-confirm")).toHaveFocus(),
    );
    await user.keyboard("{Enter}");

    await waitFor(() => expect(name()).toHaveValue("house"));
    await waitFor(() => expect(went()).toMatch(/\/inventory\/house$/));
    await waitFor(async () =>
      expect(await project.read("main.hcl")).toContain('system "house"'),
    );
    const hcl = await project.read("main.hcl");
    await expect(hcl).toContain('"/house/a/x"');
    await expect(hcl).not.toContain("home");
    await waitFor(async () =>
      expect(await project.read("views/home.hcl")).toMatch(
        /system\s*=\s*"house"/,
      ),
    );
    const view = await project.read("views/home.hcl");
    await expect(view).toContain('view "home"');
    await expect(view).toContain('node "house/a"');
    await expect(view).not.toContain('"home/');

    await undo();
    await waitFor(() => expect(name()).toHaveValue("home"));
    await waitFor(() => expect(went()).toMatch(/\/inventory\/home$/));
    await waitFor(async () =>
      expect(await project.read("main.hcl")).toBe(MODEL),
    );
    await waitFor(async () =>
      expect(await project.read("views/home.hcl")).toBe(HOME_VIEW),
    );
  },
};
