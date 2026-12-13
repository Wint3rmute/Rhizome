import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, within } from "storybook/test";
import { projectSlug } from "../../../../../vfs/slug";
import { localProjectId } from "../../../../../vfs/projectId";
import {
  createProjectWithFiles,
  projectStore,
} from "../../../../../ProjectState.svelte";
import Interfaces from "./Interfaces.svelte";

// A project's id is `local/` plus the slug of its name, so the args can be
// built at module scope while the seeding runs lazily from loaders.
const SEEDED_NAME = "Interfaces story";
const SEEDED_ID = localProjectId(projectSlug(SEEDED_NAME));
const EMPTY_NAME = "Interfaces empty story";
const EMPTY_ID = localProjectId(projectSlug(EMPTY_NAME));

// A flight controller with four outward-facing ports: three wired to
// neighbours, one required port nothing is wired to (W010). Only the uart
// protocol has messages, so the expanded detail shows both the fields and the
// "no messages yet" placeholder.
const INTERFACES_HCL = `project {
  name    = "interfaces-demo"
  version = "0.1.0"
}

protocol "uart" {
  roles = ["peer"]
  leaf  = true

  message "nav-pvt" {
    full_name = "Navigation position/velocity/time solution"

    field "latitude" {
      type = "int32"
      unit = "deg*1e7"
    }

    field "fix_type" {
      type = "uint8"
    }
  }
}

protocol "crsf" {
  roles = ["provider", "consumer"]
  leaf  = true
}

protocol "power-dc" {
  roles = ["provider", "consumer"]
  leaf  = true
}

protocol "telemetry" {
  roles = ["provider", "consumer"]
  leaf  = true
}

component "flight-controller" {
  full_name = "Main flight computer"
  icon      = "computer"
  color     = "violet"
  tags      = ["electronics"]
  leaf      = true

  port "gps-serial" {
    full_name = "UART link for GPS data"
    protocol  = "uart"
    role      = "peer"
    external  = true
    tags      = ["data", "navigation"]
  }

  port "rc-in" {
    full_name = "CRSF serial: receiver to FC"
    protocol  = "crsf"
    role      = "consumer"
    external  = true
    tags      = ["rf", "control"]
  }

  port "power-in" {
    full_name = "5V BEC power input"
    protocol  = "power-dc"
    role      = "consumer"
    external  = true
    tags      = ["power"]
  }

  port "telemetry-out" {
    full_name = "Telemetry downlink"
    protocol  = "telemetry"
    role      = "provider"
    external  = true
    tags      = ["rf", "data"]
  }

  port "spare-io" {
    full_name = "Spare I/O, not yet specified"
    role      = "peer"
    external  = true
    required  = false
  }

  port "swd" {
    full_name = "Debug header, internal"
    protocol  = "uart"
    role      = "peer"
  }
}

component "gps-rcvr" {
  full_name = "u-blox M10 GNSS receiver"
  leaf      = true

  port "serial" {
    protocol = "uart"
    role     = "peer"
  }
}

component "radio-rx" {
  full_name = "ELRS 868MHz receiver"
  leaf      = true

  port "crsf" {
    protocol = "crsf"
    role     = "provider"
  }
}

component "bec" {
  full_name = "5V regulator"
  leaf      = true

  port "out" {
    protocol = "power-dc"
    role     = "provider"
  }
}

system "quadcopter" {
  instance "flight-controller" { source = "flight-controller" }
  instance "gps-rcvr" { source = "gps-rcvr" }
  instance "radio-rx" { source = "radio-rx" }
  instance "bec" { source = "bec" }

  connection "gps-link" {
    from = "flight-controller/gps-serial"
    to   = "gps-rcvr/serial"
  }

  connection "rc-link" {
    from = "radio-rx/crsf"
    to   = "flight-controller/rc-in"
  }

  connection "power-rail" {
    from = "bec/out"
    to   = "flight-controller/power-in"
  }
}
`;

async function ensureProject() {
  const existing = await projectStore.listProjects();
  return (
    existing.find((p) => p.id === SEEDED_ID) ??
    (await createProjectWithFiles(SEEDED_NAME, [
      { path: "main.hcl", content: INTERFACES_HCL },
    ]))
  );
}

async function ensureEmptyProject() {
  const existing = await projectStore.listProjects();
  return (
    existing.find((p) => p.id === EMPTY_ID) ??
    (await createProjectWithFiles(EMPTY_NAME, [
      { path: "main.hcl", content: 'project {\n  name = "empty"\n}\n' },
    ]))
  );
}

const meta = {
  title: "Pages/Interfaces",
  component: Interfaces,
  parameters: { layout: "fullscreen" },
  args: { projectId: SEEDED_ID },
} satisfies Meta<typeof Interfaces>;

export default meta;

type Story = StoryObj<typeof meta>;

// The page opens on the first placed component that has outward-facing
// interfaces: the flight controller's four, one of them with a W010 warning.
export const Default: Story = {
  loaders: [ensureProject],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rows = await canvas.findAllByTestId("interface-row");
    await expect(rows).toHaveLength(5);
    // The header carries the component's own icon, in its model colour.
    const icon = canvas.getByTestId("interfaces-scope-icon");
    await expect(icon).toHaveAttribute("data-icon", "computer");
    await expect(icon.style.color).toBe("var(--violet)");
    // The internal debug port is not part of the boundary.
    await expect(canvas.queryByText("swd")).not.toBeInTheDocument();
    await expect(
      within(canvas.getByTestId("scope-chip")).getByText(
        "quadcopter/flight-controller",
      ),
    ).toBeTruthy();
    // The unwired required port carries the warning, the wired ones do not.
    const telemetry = rows.find((r) => r.dataset.port === "telemetry-out");
    await expect(telemetry).toBeDefined();
    await expect(
      within(telemetry ?? canvasElement).getByText("W010"),
    ).toBeTruthy();
    await expect(canvas.getAllByText("W010")).toHaveLength(1);
  },
};

// Every chapter starts open: one whose component has no outward-facing
// ports says so at once, instead of hiding the note behind its header.
export const ChapterWithNothingToList: Story = {
  loaders: [ensureProject],
  parameters: {
    sveltekit_experimental: {
      state: {
        page: {
          url: new URL(
            "http://localhost/?scope=quadcopter/flight-controller&scope=quadcopter/gps-rcvr",
          ),
        },
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findAllByTestId("interface-section"),
    ).toHaveLength(2);
    const gps = canvasElement.querySelector<HTMLElement>(
      '[data-scope="quadcopter/gps-rcvr"]',
    );
    await expect(gps).not.toBeNull();
    await expect(
      within(gps ?? canvasElement).getByRole("button", { expanded: true }),
    ).toBeTruthy();
    await expect(
      await canvas.findByTestId("interfaces-empty-scope"),
    ).toBeVisible();
  },
};

// The warning badge opens the row to the same diagnostic row the bottom bar
// uses (severity glyph, linked code, message) plus what to change.
export const WarningDetail: Story = {
  loaders: [ensureProject],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rows = await canvas.findAllByTestId("interface-row");
    const row = rows.find((r) => r.dataset.port === "telemetry-out");
    if (row === undefined) throw new Error("no telemetry-out row");
    await userEvent.click(within(row).getByTestId("interface-warning"));
    const panel = within(await canvas.findByTestId("interface-warnings"));
    await expect(panel.getByRole("link", { name: "W010" })).toBeTruthy();
    // Where the warning stems from, linking to the Code page like the bar.
    const location = panel.getByTestId("diagnostic-location");
    await expect(location).toHaveTextContent(/^main\.hcl:\d+$/);
    await expect(location.getAttribute("href")).toContain(
      "/code?file=main.hcl",
    );
    await expect(panel.getByText(/not wired to anything outside/)).toBeTruthy();
    await expect(panel.getByText(/set required = false/)).toBeTruthy();
  },
};

// A port that names no protocol says so in its cell and in a warning, and the
// warning explains the fix without a spec link (the compiler has no code for it).
export const NoProtocolSpecified: Story = {
  loaders: [ensureProject],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rows = await canvas.findAllByTestId("interface-row");
    const row = rows.find((r) => r.dataset.port === "spare-io");
    if (row === undefined) throw new Error("no spare-io row");
    await expect(
      within(row).getByTestId("protocol-unspecified"),
    ).toHaveTextContent("Not specified");
    await userEvent.click(within(row).getByTestId("interface-warning"));
    const panel = within(await canvas.findByTestId("interface-warnings"));
    await expect(panel.getByText("no-protocol")).toBeTruthy();
    await expect(panel.queryByRole("link", { name: "no-protocol" })).toBeNull();
    await expect(panel.getByText(/No protocol specified/)).toBeTruthy();
  },
};

// A row opens in place to its wiring and the messages of its protocol.
export const ExpandedRow: Story = {
  loaders: [ensureProject],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Show details of gps-serial" }),
    );
    const detail = within(await canvas.findByTestId("interface-detail"));
    await expect(detail.getByText("nav-pvt")).toBeTruthy();
    await expect(detail.getByText("latitude")).toBeTruthy();
    await expect(detail.getByText(/gps-link/)).toBeTruthy();
  },
};

// The whole row is the target, not only the chevron: clicking a cell opens
// the details, and a second click closes them again.
export const ClickingARowTogglesItsDetails: Story = {
  tags: ["no-vrt"],
  loaders: [ensureProject],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = (await canvas.findAllByTestId("interface-row"))[0];
    if (row === undefined) throw new Error("no interface rows");
    const cell = within(row).getByText("uart");
    await userEvent.click(cell);
    await expect(await canvas.findByTestId("interface-detail")).toBeTruthy();
    await userEvent.click(cell);
    await expect(canvas.queryByTestId("interface-detail")).toBeNull();
  },
};

// A protocol without messages gets a placeholder rather than an empty block.
export const ExpandedRowWithoutMessages: Story = {
  tags: ["no-vrt"],
  loaders: [ensureProject],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Show details of rc-in" }),
    );
    await expect(await canvas.findByTestId("no-messages")).toHaveTextContent(
      "No messages are defined for crsf yet.",
    );
  },
};

export const EmptyModel: Story = {
  args: { projectId: EMPTY_ID },
  loaders: [ensureEmptyProject],
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByTestId("interfaces-empty-model"),
    ).toBeTruthy();
  },
};
