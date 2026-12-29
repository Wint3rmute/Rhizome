import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import { toastState } from "../../../../../ToastState.svelte";
import Inventory from "./Inventory.svelte";
import { inventoryPanes } from "./panes";

// Protocols in Inventory: every edit is written to the model file, a refused
// one says so and writes nothing, a rename asks first and takes its ports and
// carriers along, and a protocol in use can't be deleted. A link names the
// protocol to open.
const MODEL = `project {
  name    = "protocols"
  version = "0.1.0"
}

protocol "power" {
  full_name = "DC power"
}

protocol "bus" {
}

component "battery" {
  leaf = true

  port "out" {
    protocol = "power"
    role     = "provider"
  }
}
`;

// The same, with bus carrying power: a port and a protocol both name it.
const CARRIED = MODEL.replace(
  'protocol "bus" {\n}',
  'protocol "bus" {\n  encapsulates = ["power"]\n}',
);

const project = storyProject("Inventory protocols", { "main.hcl": MODEL });
const carried = storyProject("Inventory carried protocol", {
  "main.hcl": CARRIED,
});

const goto = fn();

/** Opens the page at a protocol's link. */
function at(protocol: string) {
  return {
    sveltekit_experimental: {
      state: {
        page: {
          url: new URL(`http://localhost/?tab=protocols&protocol=${protocol}`),
        },
      },
    },
  };
}

const meta = {
  title: "Pages/Inventory/Protocol Edits",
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

async function open(canvasElement: HTMLElement, protocol: string) {
  const page = within(canvasElement);
  const body = within(canvasElement.ownerDocument.body);
  const user = userEvent.setup();
  const pane = () => within(page.getByTestId("protocol-detail-pane"));
  // A link opens the tab and the protocol it names.
  await waitFor(() =>
    expect(pane().getByLabelText("Protocol name")).toHaveValue(protocol),
  );
  await expect(page.getByRole("tab", { name: "Protocols" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  return {
    page,
    body,
    user,
    pane,
    went: () => String(goto.mock.lastCall?.[0] ?? ""),
  };
}

/** Full name, leaf and the protocols it carries reach the file. */
export const Overview: Story = {
  parameters: at("power"),
  play: async ({ canvasElement }) => {
    const { user, pane } = await open(canvasElement, "power");
    const model = () => project.read("main.hcl");
    const fullName = pane().getByLabelText("Full name");
    await user.clear(fullName);
    await user.type(fullName, "DC power delivery");
    await user.tab();
    await waitFor(async () =>
      expect(await model()).toContain('full_name = "DC power delivery"'),
    );
    await user.click(pane().getByLabelText(/^Leaf/));
    await waitFor(async () =>
      expect(await model()).toMatch(
        /protocol "power" \{[\s\S]*leaf\s*=\s*true/,
      ),
    );

    await expect(
      pane().getByTestId("protocol-encapsulates-empty"),
    ).toHaveTextContent("Carries no other protocols");
    const search = pane().getByLabelText("Add a protocol");
    await user.click(search);
    const options = pane().getAllByTestId("protocol-encapsulates-option");
    await expect(options.map((o) => o.textContent.trim())).toEqual([
      expect.stringContaining("bus"),
    ]);
    await user.type(search, "bus");
    await user.click(pane().getByTestId("protocol-encapsulates-option"));
    await expect(
      pane().getByTestId("protocol-encapsulates-list"),
    ).toHaveTextContent("bus");
    await waitFor(async () =>
      expect(await model()).toMatch(/encapsulates\s*=\s*\["bus"\]/),
    );
    await expect(pane().getByLabelText("Add a protocol")).toBeDisabled();

    await user.click(pane().getByRole("button", { name: "Remove bus" }));
    await expect(
      pane().getByTestId("protocol-encapsulates-empty"),
    ).toBeVisible();
    await waitFor(async () =>
      expect(await model()).not.toMatch(/encapsulates\s*=/),
    );
  },
};

/** Roles that leave out a port's role are refused: a toast says so, the
 * field goes back, and nothing is written. */
export const Refused: Story = {
  parameters: at("power"),
  play: async ({ canvasElement }) => {
    const { user, pane } = await open(canvasElement, "power");
    const roles = pane().getByLabelText(/^Roles/);
    const since = Math.max(-1, ...toastState.toasts.map((toast) => toast.id));
    await user.type(roles, "consumer");
    await user.tab();
    await waitFor(() =>
      expect(
        toastState.toasts.some(
          (toast) =>
            toast.id > since && toast.message.includes("Change refused"),
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(roles).toHaveValue(""));
    await expect(await project.read("main.hcl")).toBe(MODEL);
  },
};

/** A rename is checked, asked, and takes the port and the carrier along,
 * with undo. */
export const Rename: Story = {
  args: { projectId: carried.id },
  loaders: [() => carried.seed()],
  parameters: at("power"),
  play: async ({ canvasElement }) => {
    const { body, user, pane, went } = await open(canvasElement, "power");
    const model = () => carried.read("main.hcl");
    const name = () => pane().getByLabelText("Protocol name");
    const rename = async (to: string, key = "{Enter}") => {
      await user.clear(name());
      await user.type(name(), `${to}${key}`);
    };

    await rename("bus");
    await expect(pane().getByTestId("protocol-name-error")).toHaveTextContent(
      "A protocol named “bus” already exists.",
    );
    await expect(await model()).toBe(CARRIED);
    await rename("draft", "{Escape}");
    await expect(name()).toHaveValue("power");

    await rename("dc");
    const dialog = within(await body.findByTestId("rename-confirm-modal"));
    await expect(dialog.getByTestId("rename-protocol-ports")).toHaveTextContent(
      "battery · out",
    );
    await expect(
      dialog.getByTestId("rename-protocol-carriers"),
    ).toHaveTextContent("bus");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(body.queryByTestId("rename-confirm-modal")).toBeNull(),
    );
    await expect(await model()).toBe(CARRIED);

    await rename("dc");
    await user.click(await body.findByTestId("rename-confirm"));
    await waitFor(() =>
      expect(went()).toMatch(/\/inventory\?tab=protocols&protocol=dc$/),
    );
    await waitFor(() => expect(name()).toHaveValue("dc"));
    await waitFor(async () => expect(await model()).toContain('protocol "dc"'));
    const renamed = await model();
    await expect(renamed).toMatch(/protocol\s*=\s*"dc"/);
    await expect(renamed).toMatch(/encapsulates\s*=\s*\["dc"\]/);
    await expect(renamed).not.toContain('"power"');

    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() =>
      expect(went()).toMatch(/\/inventory\?tab=protocols&protocol=power$/),
    );
    await waitFor(async () => expect(await model()).toBe(CARRIED));
  },
};

/** A protocol in use names its users and can't be deleted until they are
 * gone. */
export const DeleteInUse: Story = {
  parameters: at("power"),
  play: async ({ canvasElement }) => {
    const { page, user, pane, went } = await open(canvasElement, "power");
    const model = () => project.read("main.hcl");
    await user.click(pane().getByRole("tab", { name: "Delete" }));
    await expect(pane().getByTestId("protocol-delete-confirm")).toBeDisabled();
    await expect(
      pane().getByLabelText(/type "power" to confirm/i),
    ).toBeDisabled();
    const blockers = pane().getByTestId("inventory-delete-blockers");
    await expect(blockers).toHaveTextContent("battery");
    await expect(blockers).toHaveTextContent("out");

    // Delete the battery, which drops its port.
    await user.click(page.getByRole("tab", { name: "Components" }));
    await user.click(page.getAllByText("battery")[0] as Element);
    const detail = () => within(page.getByTestId("inventory-detail-pane"));
    await user.click(detail().getByRole("tab", { name: "Delete" }));
    await user.type(
      detail().getByLabelText(/type "battery" to confirm/i),
      "battery",
    );
    await user.click(detail().getByTestId("inventory-delete-confirm"));
    await waitFor(async () =>
      expect(await model()).not.toContain('component "battery"'),
    );

    await user.click(page.getByRole("tab", { name: "Protocols" }));
    await user.click(page.getAllByText("power")[0] as Element);
    await user.click(pane().getByRole("tab", { name: "Delete" }));
    await user.type(pane().getByLabelText(/type "power" to confirm/i), "power");
    await user.click(pane().getByTestId("protocol-delete-confirm"));
    await waitFor(async () =>
      expect(await model()).not.toContain('protocol "power"'),
    );
    await waitFor(() => expect(went()).toMatch(/\/inventory\?tab=protocols$/));
  },
};

/** A link to a protocol that isn't there opens the tab with nothing in it. */
export const UnknownLink: Story = {
  parameters: at("nope"),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await waitFor(() =>
      expect(page.getByRole("tab", { name: "Protocols" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    await expect(
      await page.findByText(
        "Select a protocol in the Inventory Browser to inspect it.",
      ),
    ).toBeVisible();
    await expect(page.queryByText(/Something went wrong/i)).toBeNull();
  },
};
