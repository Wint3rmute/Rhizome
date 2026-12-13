import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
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

export const Open: Story = {
  args: {},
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
