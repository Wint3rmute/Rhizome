import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { takePaletteRequest } from "../commands/paletteRequest.svelte";
import { requestShortcutsHelp } from "../commands/shortcutsHelpRequest.svelte";
import {
  clearCurrentProject,
  createProjectWithMainFile,
  projectStore,
  setCurrentProject,
} from "../ProjectState.svelte";
import { projectSlug } from "../vfs/slug";
import { localProjectId } from "../vfs/projectId";
import Navbar from "./Navbar.svelte";
import { paletteShortcutHint } from "./palette/commandPalette";

// Deterministic project id so seeding can stay lazy (and out of module
// scope — top-level await in story files races the vitest-addon's test
// registration), while staying idempotent across
// module re-evaluations.
const NAVBAR_PROJECT_NAME = "Navbar Story Project";
// A project's id is `local/` plus the slug of its name (see vfs/projectId), so
// a story derives its fixture id the same way the app does — synchronously,
// because the meta args below need it at module scope.
const NAVBAR_PROJECT_ID = localProjectId(projectSlug(NAVBAR_PROJECT_NAME));

// The Navbar reads everything from the shared ProjectState singleton, so the stories drive that singleton
// rather than injecting fixtures through props: seed the project and make it
// the active one.
//
// The score badge and the strictness control used to be seeded here too. Both
// live in the diagnostics bar now, so the navbar has nothing left to seed —
// and nothing left that a project can switch on or off.
async function ensureNavbarProject(): Promise<void> {
  const existing = await projectStore.listProjects();
  if (!existing.some((p) => p.id === NAVBAR_PROJECT_ID)) {
    await createProjectWithMainFile(
      NAVBAR_PROJECT_NAME,
      `project { name = "Navbar Story Project" }`,
    );
  }
  await setCurrentProject(NAVBAR_PROJECT_ID);
}

// Leaves no story pinned to the fixture project.
function clearNavbarProject(): void {
  clearCurrentProject();
}

const meta = {
  title: "Components/Navbar",
  component: Navbar,
  parameters: {
    layout: "fullscreen",
  },
  beforeEach: [ensureNavbarProject],
  afterEach: [clearNavbarProject],
} satisfies Meta<typeof Navbar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Desktop: Story = {
  tags: ["no-vrt"],
  parameters: {
    viewport: { defaultViewport: "responsive" },
  },
  play: async ({ canvasElement }) => {
    // Slim bar: 36px (`h-9`), one step below the canvas toolbar — not the
    // old 48px (`h-12`). Pins the vertical slimming so it cannot drift back.
    const bar = canvasElement.querySelector(".navbar");
    if (!bar) throw new Error("navbar should be rendered");
    await expect(bar.getBoundingClientRect().height).toBeCloseTo(36, 0);
  },
};

// The navbar only renders its workspace links, the project title
// and the palette button when a project is open — all of it reads the
// ProjectState singleton, which no `args` can supply. `beforeEach` seeds it
// for the test runner.
//
// Opted out of VRT: the static Storybook build VRT screenshots has no
// `beforeEach`, and the loader that would stand in for it writes the state
// *after* the story has already rendered — measured, the capture shows a
// navbar with no project at all. A baseline like that would look like
// "the project-scoped controls are invisible", which is the opposite of
// what the component does.
export const ProjectOpen: Story = {
  tags: ["no-vrt"],
  parameters: {
    viewport: { defaultViewport: "responsive" },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Queried by label rather than by role: the button lives in the
    // `hidden lg:flex` row and the test browser's viewport is narrower
    // than that breakpoint, so it is in the document but not in the
    // accessibility tree here. VRT honours the `viewport` parameter above
    // and captures it where it is visible.
    const button = canvas.getByLabelText("Open the go-to palette");
    await expect(button).toBeInTheDocument();
    // Its tooltip spells the chord the way this platform writes it — a
    // button that says "Ctrl" on a Mac teaches the wrong keystroke. The
    // expectation goes through the same helper as the component, so it
    // holds on macOS (⌘K) and everywhere else (Ctrl+K).
    const expected = `Go to file or command (${paletteShortcutHint(navigator.userAgent)})`;
    await expect(button).toHaveAttribute("title", expected);
    // The chord is also visible next to the icon, written the same way.
    await expect(
      within(button).getByText(paletteShortcutHint(navigator.userAgent)),
    ).toBeInTheDocument();
  },
};

export const MobileCollapsed: Story = {
  tags: ["no-vrt"],
  globals: {
    viewport: { value: "mobile1" },
  },
  parameters: {
    viewport: { defaultViewport: "mobile1" },
  },
  args: {
    isOpen: false,
  },
};

export const MobileExpanded: Story = {
  tags: ["vrt-netrunner"],
  globals: {
    viewport: { value: "mobile1" },
  },
  parameters: {
    viewport: { defaultViewport: "mobile1" },
  },
  args: {
    isOpen: true,
  },
};

// Outside a project the brand is the logo mark followed by the "Rhizome"
// wordmark. Replaces two navbar-logo e2e tests: nothing in them needs a
// server, only the rendered navbar with no project open.
export const LogoLeftOfWordmark: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    clearCurrentProject();
    const canvas = within(canvasElement);
    const logo = await canvas.findByTestId("navbar-logo");
    const brand = canvas.getByRole("link", { name: "Rhizome" });
    const logoBox = logo.getBoundingClientRect();
    const brandBox = brand.getBoundingClientRect();
    // Inside the brand link, ahead of the wordmark.
    await expect(logoBox.x).toBeGreaterThanOrEqual(brandBox.x);
    const range = document.createRange();
    const text = [...brand.childNodes].find(
      (n) =>
        n.nodeType === Node.TEXT_NODE && n.textContent?.trim() === "Rhizome",
    );
    if (!text) throw new Error("wordmark text node missing");
    range.selectNodeContents(text);
    const textBox = range.getBoundingClientRect();
    await expect(logoBox.x + logoBox.width).toBeLessThanOrEqual(textBox.x);
    // Vertically centred on the same line as the text.
    const logoMid = logoBox.y + logoBox.height / 2;
    const textMid = textBox.y + textBox.height / 2;
    await expect(Math.abs(logoMid - textMid)).toBeLessThanOrEqual(2);
  },
};

// The mark is a mask over currentColor: it has to take the text colour in
// every theme rather than staying black on a dark navbar.
export const LogoFollowsTextColour: Story = {
  tags: ["no-vrt"],
  afterEach: () => {
    document.documentElement.removeAttribute("data-theme");
  },
  play: async ({ canvasElement }) => {
    clearCurrentProject();
    const canvas = within(canvasElement);
    const logo = await canvas.findByTestId("navbar-logo");
    const link = logo.closest("a");
    if (!link) throw new Error("brand link missing");
    for (const theme of ["light", "dark"]) {
      document.documentElement.setAttribute("data-theme", theme);
      await expect(getComputedStyle(logo).backgroundColor).toBe(
        getComputedStyle(link).color,
      );
      await expect(getComputedStyle(logo).maskImage).toContain("url(");
    }
  },
};

/** Outside a project the search button asks for the projects palette; it is
 * shown only on a desktop-wide window. */
export const SearchOutsideAProject: Story = {
  tags: ["no-vrt"],
  beforeEach: () => {
    clearCurrentProject();
  },
  parameters: {
    viewport: {
      defaultViewport: "desktop",
      viewports: {
        desktop: {
          name: "Desktop",
          styles: { width: "1024px", height: "768px" },
        },
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    takePaletteRequest();
    const button = canvas.getByRole("button", {
      name: "Open the go-to palette",
    });
    await userEvent.click(button);
    await expect(takePaletteRequest()).toBeNull();
  },
};

/** Just below desktop width there is no search button. */
export const NoSearchButtonBelowDesktop: Story = {
  tags: ["no-vrt"],
  parameters: {
    viewport: {
      defaultViewport: "narrow",
      viewports: {
        narrow: {
          name: "Narrow",
          styles: { width: "1023px", height: "768px" },
        },
      },
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", {
        name: "Open the go-to palette",
        hidden: true,
      }),
    ).not.toBeVisible();
  },
};

/** ? opens the shortcuts help from anywhere but a field, and so does the
 * palette's row; Escape closes it. */
export const ShortcutsHelp: Story = {
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const user = userEvent.setup();
    const help = () => canvas.queryByTestId("shortcuts-help");
    await user.keyboard("?");
    await expect(await canvas.findByTestId("shortcuts-help")).toBeVisible();
    await expect(
      canvas.getByRole("heading", { name: "Modeling · Editing" }),
    ).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(help()).toBeNull());

    requestShortcutsHelp();
    await expect(await canvas.findByTestId("shortcuts-help")).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(help()).toBeNull());

    // Typed into a field, ? is a character.
    const field = document.createElement("input");
    canvasElement.append(field);
    await user.click(field);
    await user.keyboard("a?");
    await expect(field).toHaveValue("a?");
    await expect(help()).toBeNull();
    field.remove();
  },
};
