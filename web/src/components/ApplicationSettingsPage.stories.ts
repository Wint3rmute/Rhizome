import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fireEvent, fn, userEvent, within } from "storybook/test";
import {
  setTransitionMs,
  setUndoTransitionMs,
} from "../TransitionState.svelte";
import { setWarningLevel } from "../WarningLevelState.svelte";
import { resetThreadIconSize } from "../threads/iconSize.svelte";
import { THREAD_ICON_SIZE_STORAGE_KEY } from "../threads/iconSizeSetting";
import { storedOnlyHere } from "../storyStorage";
import ApplicationSettingsPage from "./ApplicationSettingsPage.svelte";

const meta = {
  title: "Components/ApplicationSettingsPage",
  component: ApplicationSettingsPage,
  args: { onstarttour: fn() },
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof ApplicationSettingsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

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
  resetThreadIconSize();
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

export const EditsAndPersistsSettings: Story = {
  tags: ["no-vrt"],
  beforeEach: resetSettings,
  afterEach: resetTheme,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const settings = await canvas.findByTestId("application-settings-page");

    const theme = select(settings, "#settings-theme");
    await userEvent.selectOptions(theme, "dark");
    await expect(stored("THEME")).toBe("dark");

    const level = select(settings, "#settings-warning-level");
    await userEvent.selectOptions(level, "business");
    await expect(stored("RHIZOME_WARNING_LEVEL")).toBe('"business"');

    const transition = range(settings, "#settings-transition");
    await drag(transition, "1200");
    await expect(
      canvas.getByTestId("settings-transition-value"),
    ).toHaveTextContent("1200");
    await expect(stored("RHIZOME_TRANSITION_MS")).toBe("1200");

    // Undo/redo has its own duration, separate from view switches.
    const undo = range(settings, "#settings-undo-transition");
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
  beforeEach: resetSettings,
  afterEach: resetTheme,
  play: async ({ canvasElement }) => {
    const html = document.documentElement;
    const theme = select(
      await within(canvasElement).findByTestId("application-settings-page"),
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
      await within(canvasElement).findByTestId("application-settings-page"),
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

/** The thread icon size is kept for the next visit, and its reset button
 * puts the default back. */
export const IconSizeKeptAndReset: Story = {
  tags: ["no-vrt"],
  beforeEach: () => {
    const restore = storedOnlyHere(THREAD_ICON_SIZE_STORAGE_KEY, "20");
    resetThreadIconSize();
    return restore;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByTestId("application-settings-page");
    const size = range(canvasElement, "#settings-thread-icon-size");
    await expect(size).toHaveValue("20");
    await drag(size, "72");
    await expect(stored(THREAD_ICON_SIZE_STORAGE_KEY)).toBe("72");
    await userEvent.click(
      canvas.getByTestId("settings-thread-icon-size-reset"),
    );
    await expect(size).toHaveValue("20");
    await expect(stored(THREAD_ICON_SIZE_STORAGE_KEY)).toBe("20");
  },
};
