import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { dialogState } from "../../../../../DialogState.svelte";
import { storyProject } from "../../../../../storyProject";
import { toastState } from "../../../../../ToastState.svelte";
import {
  canvasOf,
  canvasTexts,
  nodeOrigin,
  noteGroup,
  noteHitBox,
  pinCanvasSize,
  placedNode,
  rectOf,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// The rows of the canvas's menus, the middle mouse button, and new views. The
// router is a stand-in here: `goto` records where the page went, and the page
// opens the view itself. The app's prompt is answered as its dialog would,
// whose own stories show it.
const node = (label: string, x: number) =>
  `  node "main/${label}" {\n    x = ${String(x)}\n    y = 200\n    width = 160\n    height = 100\n  }\n`;
const project = storyProject("View menus", {
  "main.hcl": `component "box" {
  leaf = true
}

system "main" {
  instance "pick-a" { source = "box" }
  instance "pick-b" { source = "box" }
  instance "leave-out" { source = "box" }
}
`,
  "views/main.hcl": `view "main" {
  system = "main"
${node("pick-a", 100)}${node("pick-b", 400)}${node("leave-out", 700)}  annotation {
    x    = 400
    y    = 500
    text = "A note"
  }
}
`,
});
const goto = fn();

const meta = {
  title: "Pages/Diagrams/View Menus",
  component: ModelingPage,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto } },
  },
  tags: ["no-vrt"],
  args: { projectId: project.id, requestedView: "main.hcl" },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  goto.mockClear();
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const canvas = canvasOf(canvasElement);
  const menu = () => within(page.getByTestId("context-menu"));
  /** Presses `keys` at a spot of the page, on whatever lies there. */
  const at = async (clientX: number, clientY: number, keys: string) => {
    const target = document.elementFromPoint(clientX, clientY);
    if (!target) throw new Error("nothing at that spot");
    await user.pointer([{ target, coords: { clientX, clientY } }, keys]);
  };
  const centre = (element: Element) => {
    const { x, y, width, height } = rectOf(element);
    return [x + width / 2, y + height / 2] as const;
  };
  /** An empty spot low on the canvas, clear of the toolbar on top. */
  const empty = () => {
    const { x, y } = rectOf(canvas);
    return [x + 30, y + 300] as const;
  };
  const label = (name: string) => {
    const text = [...canvas.querySelectorAll("text")].find(
      (t) => t.textContent.trim() === name,
    );
    if (!text) throw new Error(`no ${name} on the canvas`);
    return text;
  };
  return {
    page,
    user,
    canvas,
    menu,
    at,
    centre,
    empty,
    label,
    rightClick: async (name: string) => {
      await at(...centre(label(name)), "[MouseRight]");
      await page.findByTestId("context-menu");
    },
    /** Where the page went last. */
    went: () => String(goto.mock.lastCall?.[0] ?? ""),
    /** The tree row of the view that is open. */
    current: () =>
      within(page.getByTestId("modeling-pane-left"))
        .getAllByRole("button")
        .find((row) => row.getAttribute("aria-current") === "true")
        ?.textContent.trim(),
    shows: (names: string[]) =>
      waitFor(() =>
        expect(
          names.filter((n) => !canvasTexts(canvasElement).includes(n)),
        ).toEqual([]),
      ),
  };
}

/** The same row creates a component's own view, and then jumps to it. */
export const DetailView: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, menu, rightClick, went, current, shows } =
      await open(canvasElement);
    await rightClick("pick-a");
    await expect(
      [...page.getByTestId("context-menu").querySelectorAll("kbd")].map((k) =>
        k.textContent.trim(),
      ),
    ).toContain("D");
    await user.click(
      menu().getByRole("menuitem", { name: /create a detailed view/i }),
    );
    await waitFor(() => expect(went()).toMatch(/\/modeling\/pick-a\.hcl$/));
    await waitFor(() => expect(current()).toBe("pick-a.hcl"));
    await shows(["pick-a"]);
    await expect(page.getByTestId("diagram-system-label")).toHaveTextContent(
      "System: main",
    );
    await expect(await project.read("views/pick-a.hcl")).toContain(
      "main/pick-a",
    );

    await rightClick("pick-a");
    await expect(
      menu().queryByRole("menuitem", { name: /create a detailed view/i }),
    ).toBeNull();
    await user.click(
      menu().getByRole("menuitem", { name: /jump to detailed view/i }),
    );
    await expect(went()).toMatch(/\/modeling\/pick-a\.hcl$/);
    await expect(current()).toBe("pick-a.hcl");
  },
};

/** The middle button opens a component's own view, also through the dots on
 * its border, and creates it the first time. On empty canvas it pans. */
export const MiddleButton: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, canvas, at, centre, label, went, current } =
      await open(canvasElement);
    const views = async () =>
      (await project.read("views/pick-b.hcl").catch(() => "")).length > 0;

    // Dragged with the middle button, the canvas pans, and goes nowhere.
    const before = rectOf(label("pick-a")).x;
    const { x, y, height } = rectOf(canvas);
    const from = { clientX: x + 30, clientY: y + height - 30 };
    const ground = document.elementFromPoint(from.clientX, from.clientY);
    if (!ground) throw new Error("nothing at that spot");
    await user.pointer([
      { target: ground, coords: from },
      "[MouseMiddle>]",
      { target: ground, coords: { ...from, clientX: from.clientX + 60 } },
      { target: ground, coords: { ...from, clientX: from.clientX + 120 } },
      "[/MouseMiddle]",
    ]);
    await expect(Math.round(rectOf(label("pick-a")).x - before)).toBe(120);
    await expect(goto).not.toHaveBeenCalled();
    await expect(current()).toBe("main.hcl");

    await at(...centre(label("pick-b")), "[MouseMiddle]");
    await waitFor(() => expect(went()).toMatch(/\/modeling\/pick-b\.hcl$/));
    await waitFor(() => expect(current()).toBe("pick-b.hcl"));
    await expect(await views()).toBe(true);

    // Back on the first view, the same gesture finds the view it made.
    await user.click(
      within(page.getByTestId("modeling-pane-left")).getByRole("button", {
        name: "main.hcl",
      }),
    );
    await waitFor(() => expect(current()).toBe("main.hcl"));
    goto.mockClear();
    await at(...centre(label("pick-b")), "[MouseMiddle]");
    await waitFor(() => expect(went()).toMatch(/\/modeling\/pick-b\.hcl$/));
    await waitFor(() => expect(current()).toBe("pick-b.hcl"));

    // The dots on a box's border let the middle button through to the box.
    await user.click(
      within(page.getByTestId("modeling-pane-left")).getByRole("button", {
        name: "main.hcl",
      }),
    );
    await waitFor(() => expect(current()).toBe("main.hcl"));
    await user.click(placedNode(canvasElement, "leave-out"));
    const dot = await waitFor(() => {
      const found = [
        ...canvas.querySelectorAll(
          '[data-testid="diagram-side-handle"] circle',
        ),
      ][0];
      if (!found) throw new Error("no border dot");
      return found;
    });
    await at(...centre(dot), "[MouseMiddle]");
    await waitFor(() => expect(went()).toMatch(/\/modeling\/leave-out\.hcl$/));
  },
};

/** A new view from the selection: its components where they were, and its
 * note. Cancelling the name changes nothing. */
export const NewViewFromSelection: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, menu, rightClick, went, current, shows } =
      await open(canvasElement);
    const note = page.getByText("A note", { selector: "tspan" });
    const select = async () => {
      await user.click(placedNode(canvasElement, "pick-a"));
      await user.keyboard("{Shift>}");
      await user.pointer([
        { target: placedNode(canvasElement, "pick-b") },
        "[MouseLeft]",
      ]);
      await user.pointer([{ target: noteHitBox(note) }, "[MouseLeft]"]);
      await user.keyboard("{/Shift}");
    };
    const where = (name: string) => nodeOrigin(placedNode(canvasElement, name));
    const before = { a: where("pick-a"), b: where("pick-b") };
    const row = () =>
      menu().getByRole("menuitem", { name: /create new view from selection/i });
    const named = async (name: string | null) => {
      await waitFor(() => expect(dialogState.current?.kind).toBe("prompt"));
      dialogState.answer(name);
    };

    await select();
    // A right click on a selected component keeps the whole selection.
    await rightClick("pick-a");
    await user.click(row());
    await named(null);
    await expect(current()).toBe("main.hcl");
    await shows(["leave-out"]);

    await rightClick("pick-a");
    await user.click(row());
    await named("from-selection");
    await waitFor(() =>
      expect(went()).toMatch(/\/modeling\/from-selection\.hcl$/),
    );
    await waitFor(() => expect(current()).toBe("from-selection.hcl"));
    await expect(page.getByTestId("diagram-system-label")).toHaveTextContent(
      "System: main",
    );
    await shows(["pick-a", "pick-b"]);
    await expect(canvasTexts(canvasElement)).not.toContain("leave-out");
    await expect({ a: where("pick-a"), b: where("pick-b") }).toEqual(before);
    // The note came across too.
    await expect(
      noteGroup(await page.findByText("A note", { selector: "tspan" })),
    ).toBeTruthy();
  },
};

/** Empty canvas and a component each have their menu. Both open the new
 * component dialog, like a double click does, and a selected component is
 * not taken for the parent. */
export const NewComponentRows: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, menu, at, empty, rightClick } =
      await open(canvasElement);
    const modal = () => page.queryByTestId("create-component-modal");
    const closeModal = async () => {
      await user.keyboard("{Escape}");
      await waitFor(() => expect(modal()).toBeNull());
    };

    await at(...empty(), "[MouseRight]");
    for (const row of [
      /new component/i,
      /new annotation/i,
      /zoom to fill/i,
      /reset view/i,
      /toggle grid/i,
    ])
      await expect(menu().getByRole("menuitem", { name: row })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(page.queryByTestId("context-menu")).toBeNull());
    // Away from the spot the next rows are opened on.
    const [x, y] = empty();
    await at(x + 200, y + 200, "[MouseRight]");
    await user.click(menu().getByRole("menuitem", { name: /new annotation/i }));
    await expect(
      await page.findByText("New note", { selector: "tspan" }),
    ).toBeInTheDocument();

    await at(...empty(), "[MouseRight]");
    const newComponent = menu().getByRole("menuitem", {
      name: "New component",
    });
    await expect(
      within(newComponent).getByTestId("double-click-hint"),
    ).toBeVisible();
    await user.click(newComponent);
    await waitFor(() => expect(modal()).not.toBeNull());
    await closeModal();

    await rightClick("pick-a");
    const newChild = menu().getByRole("menuitem", {
      name: "New child component",
    });
    await expect(
      within(newChild).getByTestId("double-click-hint"),
    ).toBeVisible();
    await user.click(newChild);
    await waitFor(() => expect(modal()).toHaveTextContent("pick-a"));
    await closeModal();

    // With a component selected, the menu and a double click on empty canvas
    // both offer the system as the parent.
    const systemIsParent = async (opens: () => Promise<void>) => {
      await user.click(placedNode(canvasElement, "pick-a"));
      await waitFor(() =>
        expect(page.getByTestId("node-inspector")).toBeInTheDocument(),
      );
      await opens();
      const dialog = within(await page.findByTestId("create-component-modal"));
      await user.click(dialog.getByText("Use Existing Component"));
      await expect(
        page
          .getByTestId("create-component-modal")
          .querySelector("#new-comp-parent"),
      ).toHaveValue("main");
      await closeModal();
    };
    await systemIsParent(async () => {
      await at(...empty(), "[MouseRight]");
      await user.click(menu().getByRole("menuitem", { name: "New component" }));
    });
    await systemIsParent(() => at(...empty(), "[MouseLeft][MouseLeft]"));
  },
};

/** A view in a folder is addressed by its whole path, and its name must
 * still be unique. */
export const ViewInAFolder: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, went, current } = await open(canvasElement);
    const tree = within(page.getByTestId("modeling-pane-left"));
    await user.click(tree.getByRole("button", { name: "+ Folder" }));
    await waitFor(() => expect(dialogState.current?.kind).toBe("prompt"));
    dialogState.answer("sub");
    const folder = await tree.findByRole("button", { name: "sub" });
    const newFile = () => {
      const row = folder.parentElement;
      const button = row && within(row).getByTitle("New file");
      if (!button) throw new Error("the folder has no New file button");
      return button;
    };
    const create = async (name: string) => {
      await user.click(newFile());
      const modal = within(await page.findByTestId("new-view-modal"));
      const field = page
        .getByTestId("new-view-modal")
        .querySelector("#new-view-name");
      if (!field) throw new Error("no name field");
      await user.clear(field);
      await user.type(field, name);
      await user.click(modal.getByRole("button", { name: "Create view" }));
    };

    await create("nested");
    await waitFor(() =>
      expect(went()).toMatch(/\/modeling\/sub\/nested\.hcl$/),
    );
    await waitFor(() => expect(current()).toBe("nested.hcl"));

    goto.mockClear();
    await create("main");
    await waitFor(() =>
      expect(toastState.toasts.at(-1)?.message).toMatch(
        /^View "main\.hcl" already has this name\./,
      ),
    );
    await expect(goto).not.toHaveBeenCalled();
    await expect(current()).toBe("nested.hcl");
  },
};
