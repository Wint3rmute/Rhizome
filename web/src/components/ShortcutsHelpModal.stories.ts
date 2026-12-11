import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, within } from "storybook/test";
import { SHORTCUTS } from "../shortcuts/registry";
import ShortcutsHelpModal from "./ShortcutsHelpModal.svelte";

/** The keys printed on a shortcut's row, in order. */
function keysOf(modal: HTMLElement, id: string): string[] {
  return [...modal.querySelectorAll(`[data-shortcut="${id}"] kbd`)].map((kbd) =>
    kbd.textContent.trim(),
  );
}

const LINUX = "Mozilla/5.0 (X11; Linux x86_64)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)";

const meta = {
  title: "Components/ShortcutsHelpModal",
  component: ShortcutsHelpModal,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof ShortcutsHelpModal>;

export default meta;

type Story = StoryObj<typeof meta>;

// Captured at a desktop height (1280×1024), the size the two columns are
// laid out to show whole.
export const Open: Story = {
  globals: {
    viewport: { value: "desktop" },
  },
  args: {
    open: true,
    onclose: fn(),
    userAgent: LINUX,
  },
};

// The page is generated from the registry: every shortcut gets a row, its
// aliases included.
export const ListsEveryShortcut: Story = {
  tags: ["no-vrt"],
  args: {
    open: true,
    onclose: fn(),
    userAgent: LINUX,
  },
  play: async ({ canvasElement }) => {
    const modal = await within(canvasElement).findByTestId("shortcuts-help");
    for (const shortcut of SHORTCUTS) {
      await expect(
        modal.querySelector(`[data-shortcut="${shortcut.id}"]`),
        shortcut.id,
      ).not.toBeNull();
    }
    await expect(keysOf(modal, "modeling.delete")).toEqual([
      "Del",
      "Backspace",
    ]);
    await expect(keysOf(modal, "modeling.hide")).toEqual(["D"]);
    await expect(keysOf(modal, "modeling.open-docs")).toEqual(["O"]);
    await expect(keysOf(modal, "palette.open")).toEqual(["Ctrl+K"]);
  },
};

export const AppleModifiers: Story = {
  tags: ["no-vrt"],
  args: {
    open: true,
    onclose: fn(),
    userAgent: MAC,
  },
  play: async ({ canvasElement }) => {
    const modal = await within(canvasElement).findByTestId("shortcuts-help");
    await expect(keysOf(modal, "modeling.redo")).toEqual(["⌘Y", "⌘⇧Z"]);
  },
};

export const EscapeCloses: Story = {
  tags: ["no-vrt"],
  args: {
    open: true,
    onclose: fn(),
    userAgent: LINUX,
  },
  play: async ({ canvasElement, args }) => {
    await within(canvasElement).findByTestId("shortcuts-help");
    await userEvent.keyboard("{Escape}");
    await expect(args.onclose).toHaveBeenCalled();
  },
};
