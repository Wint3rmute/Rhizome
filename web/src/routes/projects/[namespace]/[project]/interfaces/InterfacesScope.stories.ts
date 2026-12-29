import type { Meta, StoryObj } from "@storybook/svelte";
import { page } from "$app/state";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import { storedOnlyHere } from "../../../../../storyStorage";
import Interfaces from "./Interfaces.svelte";
import { FILTERS_STORAGE_KEY } from "./interfaces";

// The scope bar: components in scope are chapters, filters narrow them, the
// address and the browser remember both.
const project = storyProject("Interfaces scope", {
  "main.hcl": `protocol "pwm" {}
protocol "crsf" {}

component "autopilot" {
  leaf = true
  port "motor-out" {
    protocol = "pwm"
    role     = "provider"
    external = true
    tags     = ["control"]
  }
  port "rc-in" {
    protocol = "crsf"
    role     = "consumer"
    external = true
    tags     = ["rf"]
  }
}

component "esc" {
  leaf = true
  port "pwm-in" {
    protocol = "pwm"
    role     = "consumer"
    external = true
  }
}

component "radio" {
  leaf = true
  port "crsf" {
    protocol = "crsf"
    role     = "provider"
    external = true
  }
}

component "frame" {
  leaf = true
}

system "drone" {
  instance "autopilot" { source = "autopilot" }
  instance "esc" { source = "esc" }
  instance "radio" { source = "radio" }
  instance "frame" { source = "frame" }
  connection "motors" {
    from = "autopilot/motor-out"
    to   = "esc/pwm-in"
  }
  connection "rc" {
    from = "radio/crsf"
    to   = "autopilot/rc-in"
  }
}
`,
});

// The page keeps its state in the address: follow each `goto` into it, as
// the app's router would.
const goto = fn((href: string) => {
  page.url = new URL(href, location.origin);
  return Promise.resolve();
});

const meta = {
  title: "Pages/Interfaces/Scope",
  component: Interfaces,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto } },
  },
  args: { projectId: project.id },
  tags: ["no-vrt"],
  beforeEach: () => storedOnlyHere(FILTERS_STORAGE_KEY, "[]"),
  loaders: [
    () => {
      goto.mockClear();
      return project.seed();
    },
  ],
} satisfies Meta<typeof Interfaces>;

export default meta;
type Story = StoryObj<typeof meta>;

const bar = (canvasElement: HTMLElement) =>
  within(canvasElement).findByRole("combobox", { name: "Scope and filters" });

/** Picking a component adds its chapter; Backspace in the empty bar takes
 * the last one off again, down to none, and a new chapter starts open. */
export const Chapters: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const user = userEvent.setup();
    const input = await bar(canvasElement);
    await waitFor(() =>
      expect(canvas.getAllByTestId("interface-section")).toHaveLength(1),
    );
    await expect(canvas.getByTestId("scope-chip")).toHaveTextContent(
      "autopilot",
    );

    await user.type(input, "esc");
    await user.click(
      await canvas.findByRole("option", { name: /^drone\/esc\b/ }),
    );
    await waitFor(() =>
      expect(canvas.getAllByTestId("scope-chip")).toHaveLength(2),
    );
    await expect(canvas.getAllByTestId("interface-section")).toHaveLength(2);
    await expect(page.url.search).toMatch(/scope=.*scope=/);
    await expect(canvas.getAllByTestId("peer-link")[0]).toBeVisible();

    await user.type(input, "{Backspace}");
    await waitFor(() =>
      expect(canvas.getAllByTestId("scope-chip")).toHaveLength(1),
    );
    await expect(canvas.getByTestId("scope-chip")).toHaveTextContent(
      "autopilot",
    );
    await user.type(input, "{Backspace}");
    await waitFor(() =>
      expect(canvas.queryAllByTestId("scope-chip")).toHaveLength(0),
    );
    await expect(canvas.getByTestId("interfaces-no-scope")).toHaveTextContent(
      "No component selected",
    );

    await user.type(input, "frame");
    await user.click(
      await canvas.findByRole("option", { name: /^drone\/frame\b/ }),
    );
    await waitFor(() =>
      expect(canvas.getAllByTestId("interface-section")).toHaveLength(1),
    );
    const header = within(canvas.getByTestId("interface-section")).getByRole(
      "button",
      { name: /frame/ },
    );
    await expect(header).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByTestId("interfaces-empty-scope")).toBeVisible();
    await user.click(header);
    await expect(header).toHaveAttribute("aria-expanded", "false");
    await waitFor(() =>
      expect(canvas.getByTestId("interfaces-empty-scope")).not.toBeVisible(),
    );
  },
};

/** An address that clears the scope stays empty rather than reopening the
 * default component. */
export const NoScopeInTheAddress: Story = {
  parameters: {
    sveltekit_experimental: {
      state: { page: { url: new URL("http://localhost/?scope=") } },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByTestId("interfaces-no-scope"),
    ).toBeVisible();
  },
};

/** Enter takes the highlighted suggestion, and the filters are remembered
 * for the next visit until they are removed. */
export const RemembersFilters: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const user = userEvent.setup();
    const input = await bar(canvasElement);
    await user.type(input, "tag:contr");
    await expect(
      await canvas.findByRole("option", { name: /tag:control/ }),
    ).toBeVisible();
    await user.keyboard("{Enter}");
    await expect(await canvas.findByTestId("filter-chip")).toHaveTextContent(
      /tag:control/,
    );
    await expect(localStorage.getItem(FILTERS_STORAGE_KEY)).toMatch(
      /tag:control/,
    );

    await user.click(
      canvas.getByRole("button", { name: "Remove filter tag:control" }),
    );
    await waitFor(() =>
      expect(canvas.queryAllByTestId("filter-chip")).toHaveLength(0),
    );
    await expect(localStorage.getItem(FILTERS_STORAGE_KEY)).not.toMatch(
      /tag:control/,
    );
  },
};

/** A later visit, with no filters in the address, opens with the ones
 * remembered. */
export const OpensWithRememberedFilters: Story = {
  beforeEach: () => storedOnlyHere(FILTERS_STORAGE_KEY, '["tag:control"]'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId("filter-chip")).toHaveTextContent(
      /tag:control/,
    );
    await waitFor(() =>
      expect(canvas.getAllByTestId("interface-row")).toHaveLength(1),
    );
  },
};

/** S focuses the bar from anywhere, so a query can be typed at once; in the
 * bar it is just a letter. */
export const FocusesOnS: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const user = userEvent.setup();
    const input = await bar(canvasElement);
    await expect(canvas.getByTestId("scope-bar-shortcut")).toHaveTextContent(
      "S",
    );
    await expect(input).not.toHaveFocus();
    await user.keyboard("s");
    await expect(input).toHaveFocus();
    await expect(input).toHaveValue("");
    await expect(
      canvas.queryByTestId("scope-bar-shortcut"),
    ).not.toBeInTheDocument();
    await user.keyboard("tag:rf{Enter}");
    await expect(await canvas.findByTestId("filter-chip")).toHaveTextContent(
      /tag:rf/,
    );
    await user.keyboard("s");
    await expect(input).toHaveValue("s");
  },
};
