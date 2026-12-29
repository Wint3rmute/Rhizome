import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import Inventory from "./Inventory.svelte";
import { inventoryPanes } from "./panes";

// Creating and deleting on the Inventory page: each tab's "+ New" writes a
// system, component or protocol to the model and opens it, an entity without
// a view offers one, and the Delete tab takes a name out of the model.
const project = storyProject("Inventory create", {
  "main.hcl": `component "lamp" {
  leaf = true
}

component "spare" {
  leaf = true
}

system "main" {
  instance "lamp" { source = "lamp" }
}

// A second system: a new view is still bound to the first.
system "rack" {}
`,
});

const goto = fn();

const meta = {
  title: "Pages/Inventory/Create And Delete",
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

/** A block of the model file, from its header to its closing brace. */
function block(hcl: string, header: string): string {
  const start = hcl.indexOf(`${header} {`);
  if (start === -1) return "";
  return hcl.slice(start, hcl.indexOf("\n}", start));
}

async function open(canvasElement: HTMLElement) {
  const page = within(canvasElement);
  const user = userEvent.setup();
  const modelFile = () => project.read("main.hcl");
  const field = (modal: string, id: string) => {
    const element = page
      .getByTestId(modal)
      .querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`);
    if (!element) throw new Error(`no field ${id}`);
    return element;
  };
  await page.findByRole("tab", { name: "Systems" });
  return {
    page,
    user,
    modelFile,
    field,
    went: () => String(goto.mock.lastCall?.[0] ?? ""),
    tab: (name: string) => user.click(page.getByRole("tab", { name })),
    add: () => user.click(page.getByTestId("inventory-add-entity")),
    pick: (label: string) => user.click(page.getAllByText(label)[0] as Element),
    gone: (testId: string) =>
      waitFor(() => expect(page.queryByTestId(testId)).toBeNull()),
  };
}

/** Each tab's "+ New" creates its kind of entity and opens it. */
export const AddButtons: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, modelFile, field, went, tab, add, gone } =
      await open(canvasElement);
    await expect(
      page.getAllByRole("tab").map((t) => t.textContent.trim()),
    ).toEqual(expect.arrayContaining(["Components", "Systems", "Protocols"]));
    await expect(page.queryByRole("tab", { name: "All" })).toBeNull();
    // The button has a row of its own under the tabs.
    const tabs = page.getByRole("tablist", { name: "Inventory filters" });
    await expect(
      page.getByTestId("inventory-add-entity").getBoundingClientRect().y,
    ).toBeGreaterThanOrEqual(tabs.getBoundingClientRect().bottom);

    await tab("Components");
    await expect(page.getByTestId("inventory-add-entity")).toHaveTextContent(
      "+ New",
    );
    await add();
    const modal = within(await page.findByTestId("create-component-modal"));
    await expect(
      modal.queryByRole("button", { name: "Use Existing Component" }),
    ).toBeNull();
    await user.type(field("create-component-modal", "new-comp-name"), "sensor");
    const advanced = modal.getByRole("button", { name: /Advanced/ });
    await user.click(advanced);
    await user.type(
      field("create-component-modal", "comp-fullname-input"),
      "Inertial sensor",
    );
    await user.type(
      field("create-component-modal", "comp-icon-input"),
      "badge-minus",
    );
    await user.selectOptions(
      field("create-component-modal", "comp-color-input"),
      "teal",
    );
    await user.selectOptions(
      field("create-component-modal", "comp-border-input"),
      "dashed",
    );
    await user.selectOptions(
      field("create-component-modal", "comp-font-input"),
      "bold",
    );
    // Folded away again, what was set stays.
    await user.click(advanced);
    await user.click(modal.getByRole("button", { name: "Create definition" }));
    await gone("create-component-modal");
    await waitFor(() => expect(went()).toMatch(/\/inventory\/sensor$/));
    await waitFor(async () =>
      expect(block(await modelFile(), 'component "sensor"')).toContain("font"),
    );
    const sensor = block(await modelFile(), 'component "sensor"');
    for (const attribute of [
      /full_name\s*=\s*"Inertial sensor"/,
      /icon\s*=\s*"badge-minus"/,
      /color\s*=\s*"teal"/,
      /border\s*=\s*"dashed"/,
      /font\s*=\s*"bold"/,
    ]) {
      await expect(sensor).toMatch(attribute);
    }

    await tab("Systems");
    await expect(page.getByTestId("inventory-add-entity")).toHaveTextContent(
      "+ New",
    );
    await add();
    await page.findByTestId("create-system-modal");
    await user.type(field("create-system-modal", "new-sys-name"), "bench");
    await user.click(
      within(page.getByTestId("create-system-modal")).getByRole("button", {
        name: "Create system",
      }),
    );
    await gone("create-system-modal");
    await waitFor(() => expect(went()).toMatch(/\/inventory\/bench$/));
    await expect(await modelFile()).toContain('system "bench"');
    await expect(
      await page.findByTestId("inventory-empty-diagram"),
    ).toBeVisible();

    await tab("Protocols");
    await waitFor(() => expect(went()).toMatch(/\/inventory\?tab=protocols$/));
    await expect(page.getByTestId("inventory-add-entity")).toHaveTextContent(
      "+ New",
    );
    await add();
    await page.findByTestId("create-protocol-modal");
    await user.type(field("create-protocol-modal", "new-proto-name"), "uart");
    await user.type(
      field("create-protocol-modal", "new-proto-full-name"),
      "Universal async",
    );
    await user.click(field("create-protocol-modal", "new-proto-leaf"));
    await user.click(
      within(page.getByTestId("create-protocol-modal")).getByRole("button", {
        name: "Create protocol",
      }),
    );
    await gone("create-protocol-modal");
    await waitFor(() =>
      expect(went()).toMatch(/\/inventory\?tab=protocols&protocol=uart$/),
    );
    await waitFor(async () =>
      expect(await modelFile()).toMatch(
        /protocol "uart" \{[\s\S]*leaf\s*=\s*true/,
      ),
    );
  },
};

/** A component or a system without a view offers to make one, bound to the
 * system, and goes to it. */
export const MakesAView: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, went, tab, pick } = await open(canvasElement);
    await tab("Components");
    await pick("spare");
    const empty = within(await page.findByTestId("inventory-empty-diagram"));
    await user.click(
      empty.getByRole("button", { name: "Create a view for this component" }),
    );
    await waitFor(() => expect(went()).toMatch(/\/modeling\/spare\.hcl$/));
    await expect(await project.read("views/spare.hcl")).toMatch(
      /system\s*=\s*"main"/,
    );

    await tab("Systems");
    await pick("main");
    const systemEmpty = await page.findByTestId("inventory-empty-diagram");
    await expect(systemEmpty).toHaveTextContent("views/main.hcl");
    await user.click(
      within(systemEmpty).getByRole("button", {
        name: "Create a view for this system",
      }),
    );
    await waitFor(() => expect(went()).toMatch(/\/modeling\/main\.hcl$/));
    await expect(await project.read("views/main.hcl")).toMatch(
      /system\s*=\s*"main"/,
    );
    // With its view there, the system is previewed instead.
    await tab("Components");
    await pick("spare");
    await waitFor(() =>
      expect(page.queryByTestId("inventory-empty-diagram")).toBeNull(),
    );
  },
};

/** The detail pane keeps its tab when another entity is picked. */
export const KeepsTheTab: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, went, tab, pick } = await open(canvasElement);
    await tab("Components");
    await pick("lamp");
    const pane = within(page.getByTestId("inventory-detail-pane"));
    await user.click(pane.getByRole("tab", { name: "Metadata" }));
    await pick("spare");
    await waitFor(() => expect(went()).toMatch(/\/inventory\/spare$/));
    await expect(pane.getByRole("tab", { name: "Metadata" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  },
};

/** The Delete tab takes a component and a system out of the model once its
 * name is typed. */
export const Deletes: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, modelFile, went, tab, pick } =
      await open(canvasElement);
    const pane = () => within(page.getByTestId("inventory-detail-pane"));
    const remove = async (name: string) => {
      await user.click(pane().getByRole("tab", { name: "Delete" }));
      const confirm = pane().getByTestId("inventory-delete-confirm");
      await expect(confirm).toBeDisabled();
      await user.type(
        pane().getByLabelText(new RegExp(`type "${name}" to confirm`, "i")),
        name,
      );
      await expect(confirm).toBeEnabled();
      await user.click(confirm);
    };

    await tab("Components");
    await pick("spare");
    await remove("spare");
    await waitFor(async () =>
      expect(await modelFile()).not.toContain('component "spare"'),
    );
    // The page moves off the deleted component.
    await waitFor(() => expect(went()).not.toMatch(/\/spare$/));

    await tab("Systems");
    await pick("main");
    await remove("main");
    await waitFor(async () =>
      expect(await modelFile()).not.toContain('system "main"'),
    );
  },
};
