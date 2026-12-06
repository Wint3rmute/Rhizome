import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fireEvent, fn, userEvent, within } from "storybook/test";
import {
  setTransitionMs,
  setUndoTransitionMs,
} from "../TransitionState.svelte";
import { setWarningLevel } from "../WarningLevelState.svelte";
import SettingsModal from "./SettingsModal.svelte";

const meta = {
  title: "Components/SettingsModal",
  component: SettingsModal,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof SettingsModal>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Open: Story = {
  args: {
    open: true,
  },
};

export const EscapeCloses: Story = {
  // VRT duplicate of Open (same open modal): no new pixels. Play still runs
  // in vitest.
  tags: ["no-vrt"],
  args: {
    open: true,
    onclose: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByTestId("settings-modal"),
    ).toBeInTheDocument();
    // Focus stays on whatever opened the modal, so this also proves the
    // window-level handler: a backdrop-only keydown would never fire.
    await userEvent.keyboard("{Escape}");
    await expect(args.onclose).toHaveBeenCalled();
  },
};

// The settings are module-level state backed by localStorage, shared by every
// story in the file: each one starts from the defaults.
//
// The theme also pins `<meta name="theme-color">`, which lives in app.html and
// so is absent from Storybook's iframe: seed one, as the app has.
function resetSettings(): void {
  if (!document.querySelector('meta[name="theme-color"]')) {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.append(meta);
  }
  setWarningLevel("component");
  setTransitionMs(800);
  setUndoTransitionMs(250);
  localStorage.clear();
}

// Controls by selector; fail loudly rather than asserting non-null.
function select(root: ParentNode, selector: string): HTMLSelectElement {
  const el = root.querySelector(selector);
  if (!(el instanceof HTMLSelectElement))
    throw new Error(`${selector} missing`);
  return el;
}

function range(root: ParentNode, selector: string): HTMLInputElement {
  const el = root.querySelector(selector);
  if (!(el instanceof HTMLInputElement)) throw new Error(`${selector} missing`);
  return el;
}

// Puts the theme back to "auto" through the control itself, while it is still
// mounted (ThemeState's setter is not importable from plain TypeScript).
async function resetTheme(): Promise<void> {
  await userEvent.selectOptions(select(document, "#settings-theme"), "auto");
}

const stored = (key: string): string | null => localStorage.getItem(key);

// Sets a range input the way dragging it does: one `input` event.
async function drag(input: HTMLElement, value: string): Promise<void> {
  await fireEvent.input(input, { target: { value } });
}

// Component test replacing the e2e "settings modal edits global settings and
// persists them": the reload half is the state modules' read-on-import, which
// their unit tests pin; what a browser adds here is the localStorage writes.
export const EditsAndPersistsSettings: Story = {
  tags: ["no-vrt"],
  args: { open: true },
  beforeEach: resetSettings,
  afterEach: resetTheme,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const dialog = await canvas.findByTestId("settings-modal");

    const theme = select(dialog, "#settings-theme");
    await userEvent.selectOptions(theme, "dark");
    await expect(stored("THEME")).toBe("dark");

    const level = select(dialog, "#settings-warning-level");
    await userEvent.selectOptions(level, "business");
    await expect(stored("RHIZOME_WARNING_LEVEL")).toBe('"business"');

    const transition = range(dialog, "#settings-transition");
    await drag(transition, "1200");
    await expect(
      canvas.getByTestId("settings-transition-value"),
    ).toHaveTextContent("1200");
    await expect(stored("RHIZOME_TRANSITION_MS")).toBe("1200");

    // Undo/redo has its own duration, separate from view switches.
    const undo = range(dialog, "#settings-undo-transition");
    await expect(undo).toHaveValue("250");
    await drag(undo, "400");
    await expect(
      canvas.getByTestId("settings-undo-transition-value"),
    ).toHaveTextContent("400");
    await expect(stored("RHIZOME_UNDO_TRANSITION_MS")).toBe("400");
    await expect(transition).toHaveValue("1200");
  },
};

export const ResetRestoresTransitionTime: Story = {
  tags: ["no-vrt"],
  args: { open: true },
  beforeEach: resetSettings,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const reset = await canvas.findByTestId("settings-transition-reset");
    // At the default, there is nothing to reset.
    await expect(reset).toBeDisabled();

    const input = range(canvasElement, "#settings-transition");
    await drag(input, "1200");
    await expect(reset).toBeEnabled();
    await userEvent.click(reset);

    await expect(input).toHaveValue("800");
    await expect(
      canvas.getByTestId("settings-transition-value"),
    ).toHaveTextContent("800 ms");
    await expect(reset).toBeDisabled();
    await expect(stored("RHIZOME_TRANSITION_MS")).toBe("800");
  },
};

export const StartTourButton: Story = {
  tags: ["no-vrt"],
  args: { open: true, onstarttour: fn() },
  beforeEach: resetSettings,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Start the guided tour" }),
    );
    await expect(args.onstarttour).toHaveBeenCalledOnce();
  },
};

// Netrunner is opt-in ("auto" never picks it), and its own tokens apply: the
// acid-lime accent and black browser chrome. The e2e keeps the reload half
// (the pre-paint script in app.html).
export const NetrunnerThemeApplies: Story = {
  tags: ["no-vrt"],
  args: { open: true },
  beforeEach: resetSettings,
  afterEach: resetTheme,
  play: async ({ canvasElement }) => {
    const html = document.documentElement;
    const theme = select(
      await within(canvasElement).findByTestId("settings-modal"),
      "#settings-theme",
    );
    await userEvent.selectOptions(theme, "netrunner");
    await expect(html).toHaveAttribute("data-theme", "netrunner");
    await expect(stored("THEME")).toBe("netrunner");
    await expect(
      getComputedStyle(html).getPropertyValue("--accent").trim(),
    ).toBe("#c6ff00");
    await expect(
      document.querySelector('meta[name="theme-color"]'),
    ).toHaveAttribute("content", "#0A0A0A");
  },
};

// The toolbar colour is pinned to the page ground, so the two must be the
// same colour and follow the theme, not just match a literal.
export const ToolbarColourFollowsTheme: Story = {
  tags: ["no-vrt"],
  args: { open: true },
  beforeEach: resetSettings,
  afterEach: resetTheme,
  play: async ({ canvasElement }) => {
    const html = document.documentElement;
    const chrome = () =>
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute("content");
    const ground = () =>
      getComputedStyle(html).getPropertyValue("--bg").trim().toUpperCase();
    const theme = select(
      await within(canvasElement).findByTestId("settings-modal"),
      "#settings-theme",
    );

    for (const [pick, colour] of [
      ["dark", "#0A0A0A"],
      ["light", "#F7F7F7"],
    ] as const) {
      await userEvent.selectOptions(theme, pick);
      await expect(html).toHaveAttribute("data-theme", pick);
      await expect(chrome()).toBe(colour);
      await expect(ground()).toBe(colour);
    }
  },
};
