import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import type { ComponentDefinitionOptions } from "../../../../../history/applyMutation";
import CreateComponentModal from "./CreateComponentModal.svelte";

const meta = {
  title: "Diagrams/CreateComponentModal",
  component: CreateComponentModal,
  args: {
    isOpen: true,
    availableParents: [
      {
        key: "quadcopter",
        label: "quadcopter",
        isSystem: true,
        path: "quadcopter",
      },
      {
        key: "quadcopter/flight-controller",
        label: "flight-controller",
        isSystem: false,
        path: "quadcopter/flight-controller",
      },
      {
        key: "ground-control",
        label: "ground-control",
        isSystem: true,
        path: "ground-control",
      },
    ],
    defaultParentKey: "quadcopter",
    reusableDefinitions: [
      {
        sourceLabel: "flight-controller",
        label: "flight-controller",
        icon: "microchip",
      },
      {
        sourceLabel: "gps-module",
        label: "gps-module",
        icon: "locate-fixed",
      },
    ],
    oncreate: fn(),
    onclose: fn(),
  },
} satisfies Meta<typeof CreateComponentModal>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The page around the dialog, once the dialog has faded in: until then a
 * visibility check sees every field in it as hidden. */
async function shownDialog(canvasElement: HTMLElement) {
  const body = within(canvasElement.ownerDocument.body);
  await waitFor(() =>
    expect(
      body.getByRole("dialog", { name: "Create New Component" }),
    ).toBeVisible(),
  );
  return body;
}

/** Only the name shows at first; the rest of the definition is folded
 * under "Advanced". */
export const Open: Story = {
  args: {},
  play: async ({ canvasElement }) => {
    const body = await shownDialog(canvasElement);
    await expect(body.getByLabelText(/Definition Name/)).toBeVisible();
    const advanced = body.getByRole("button", { name: /Advanced/ });
    await expect(advanced).toHaveAttribute("aria-expanded", "false");
    await expect(body.getByLabelText("Icon (Lucide)")).not.toBeVisible();
  },
};

/** "Advanced" unfolded: the component's properties and ports. */
export const AdvancedOpen: Story = {
  args: {},
  play: async ({ canvasElement }) => {
    const body = await shownDialog(canvasElement);
    const advanced = body.getByRole("button", { name: /Advanced/ });
    await userEvent.click(advanced);
    await expect(advanced).toHaveAttribute("aria-expanded", "true");
    await expect(body.getByLabelText("Icon (Lucide)")).toBeVisible();
    await expect(body.getByText("Ports (0)")).toBeVisible();
    // The shot is of the unfolded section, not of the toggle's focus ring.
    advanced.blur();
  },
};

/** Everything set under "Advanced" goes to the caller with the name, also
 * once the section is folded away again (regression: the icon, color,
 * border, font and full name were dropped on create). */
export const CreatesWithEveryAttribute: Story = {
  tags: ["no-vrt"],
  args: {},
  play: async ({ args, canvasElement }) => {
    const body = await shownDialog(canvasElement);
    await userEvent.type(
      body.getByLabelText(/Definition Name/),
      "inertial-sensor",
    );
    const advanced = body.getByRole("button", { name: /Advanced/ });
    await userEvent.click(advanced);
    await userEvent.type(body.getByLabelText("Full name"), "Inertial sensor");
    await userEvent.type(body.getByLabelText("Icon (Lucide)"), "badge-minus");
    await userEvent.selectOptions(body.getByLabelText("Color"), "teal");
    await userEvent.selectOptions(body.getByLabelText("Border"), "dashed");
    await userEvent.selectOptions(body.getByLabelText("Font"), "bold");
    await userEvent.click(advanced);
    await expect(body.getByLabelText("Icon (Lucide)")).not.toBeVisible();
    await userEvent.click(
      body.getByRole("button", { name: "Create definition" }),
    );
    const definition: ComponentDefinitionOptions = {
      full_name: "Inertial sensor",
      icon: "badge-minus",
      color: "teal",
      border: "dashed",
      font: "bold",
      tags: [],
      leaf: true,
      ports: [],
    };
    await expect(args.oncreate).toHaveBeenCalledWith(
      expect.objectContaining({
        label: "inertial-sensor",
        parentKey: "quadcopter",
        definition,
      }),
    );
  },
};

export const NoReusableDefinitions: Story = {
  tags: ["no-vrt"],
  args: {
    reusableDefinitions: [],
  },
};

/** The Reusable Definition picker opened near the bottom of the dialog: its
 * list floats over the dialog's footer instead of being clipped by the
 * dialog's scrolling body. */
export const ReuseDefinitionListOpen: Story = {
  args: {
    reusableDefinitions: [
      "barometer",
      "battery",
      "esc",
      "flight-controller",
      "gps-module",
      "motor",
      "radio-receiver",
    ].map((label) => ({ sourceLabel: label, label, icon: "microchip" })),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      body.getByRole("button", { name: "Use Existing Component" }),
    );
    await userEvent.click(
      body.getByRole("combobox", { name: /Reusable Definition/ }),
    );
    const list = await body.findByTestId("definition-picker-list");
    await waitFor(() => {
      const box = list.getBoundingClientRect();
      // Reaches past the dialog body, over the footer...
      void expect(box.bottom).toBeGreaterThan(
        body.getByRole("button", { name: "Cancel" }).getBoundingClientRect()
          .top,
      );
      // ...and is painted there, not clipped away: the point just above its
      // bottom edge hits the list itself.
      const hit = canvasElement.ownerDocument.elementFromPoint(
        box.left + box.width / 2,
        box.bottom - 4,
      );
      void expect(list.contains(hit)).toBe(true);
    });
  },
};
