import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { listFailsOnce } from "../storyProject";
import type { Project } from "../vfs/types";
import AppContentShell from "./AppContentShell.svelte";
import ProjectsPage from "./ProjectsPage.svelte";
import { REPO_URL } from "../links";

const sampleProject = (
  id: string,
  name: string,
  updatedAt: string,
): Project => ({
  id,
  name,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt,
});

const projects = [
  sampleProject("p1", "Drone telemetry", "2026-03-10T09:30:00.000Z"),
  sampleProject("p2", "Social media", "2026-03-08T14:05:00.000Z"),
  sampleProject("p3", "Software house", "2026-02-28T11:20:00.000Z"),
];

const meta = {
  title: "Pages/Projects",
  component: ProjectsPage,
  parameters: {
    layout: "fullscreen",
  },
  // Controlled inputs: the component never touches the project store when
  // these are supplied, so the stories render deterministic fixtures.
  // tipIndex is pinned for the same reason — the Tips panel would otherwise
  // roll a random tip per mount and flake VRT baselines.
  args: {
    loading: false,
    projects: [],
    tipIndex: 0,
  },
} satisfies Meta<typeof ProjectsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const WithProjects: Story = {
  args: {
    projects,
    // Injected so the footer renders without a server to ask (see BuildInfo).
    buildInfo: { git_sha: "07265fb" },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("heading", { name: "Projects" }),
    ).toBeInTheDocument();
    for (const project of projects) {
      await expect(canvas.getByText(project.name)).toBeInTheDocument();
    }
    await expect(
      canvas.getByRole("button", { name: "New project" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "New from example" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "Import project" }),
    ).toBeInTheDocument();
    // Pinned tipIndex renders exactly one tip: the first entry. The tip is
    // Markdown-rendered, so assert on a plain fragment (markup splits the
    // text across elements).
    await expect(canvas.getByText(/single search box/)).toBeInTheDocument();

    // The build footer sits at the bottom of the list and links to its commit.
    const build = canvas.getByRole("link", { name: /rhizome build 07265fb/ });
    await expect(build).toHaveAttribute("href", `${REPO_URL}/commit/07265fb`);
  },
};

// The list's own empty state: the landing page lives at `/`, so `/projects`
// with nothing in it says so and offers to start a project right there.
export const EmptyProjects: Story = {
  decorators: [() => ({ Component: AppContentShell })],
  args: {
    projects: [],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("heading", { name: "Projects" }),
    ).toBeInTheDocument();
    const empty = within(canvas.getByTestId("projects-empty"));
    await expect(empty.getByText("No projects yet")).toBeInTheDocument();
    await expect(
      empty.getByRole("button", { name: "New project" }),
    ).toBeInTheDocument();
    await expect(
      empty.getByRole("button", { name: "New from example" }),
    ).toBeInTheDocument();
    await expect(
      empty.getByRole("button", { name: "Import project" }),
    ).toBeInTheDocument();
    // The landing hero is not repeated here.
    await expect(
      canvas.queryByText(/Model your system architecture/),
    ).not.toBeInTheDocument();
  },
};

// The header stacks below the `sm` breakpoint so both actions sit under the
// "Projects" heading rather than running off the right edge — it overflows a
// phone-width card when they share a row. Storybook's test runner renders
// narrower than `sm`, so this story exercises the mobile layout.
export const MobileHeaderStacks: Story = {
  tags: ["no-vrt"],
  args: {
    projects,
  },
  globals: {
    viewport: { value: "mobile1" },
  },
  parameters: {
    viewport: { defaultViewport: "mobile1" },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const heading = canvas.getByRole("heading", { name: "Projects" });
    const header = heading.closest("div");
    if (!header) throw new Error("the heading should have a header container");

    const newFromExample = within(header).getByRole("button", {
      name: "New from example",
    });
    const newProject = within(header).getByRole("button", {
      name: "New project",
    });
    const importProject = within(header).getByRole("button", {
      name: "Import project",
    });

    // All actions belong to the header...
    await expect(newFromExample).toBeInTheDocument();
    await expect(importProject).toBeInTheDocument();
    // ...and sit below the heading instead of beside it.
    await expect(newProject.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      heading.getBoundingClientRect().bottom,
    );
  },
};

// Database mode keeps deleted projects in a trash under the list, where they
// can be restored or deleted for good. Opened, so the entries show.
export const WithTrash: Story = {
  args: {
    projects: projects.slice(0, 1),
    buildInfo: { git_sha: "07265fb" },
    trash: [
      {
        ...sampleProject("local/rover", "rover", "2026-03-01T08:00:00.000Z"),
        deletedAt: "2026-03-09T16:45:00.000Z",
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trash = within(canvas.getByTestId("trash"));
    await userEvent.click(trash.getByText("Trash (1)"));
    await expect(trash.getByText("rover")).toBeVisible();
    await expect(
      trash.getByRole("button", { name: "Restore" }),
    ).toBeInTheDocument();
    await expect(
      trash.getByRole("button", { name: "Delete for good" }),
    ).toBeInTheDocument();
  },
};

// Database mode, signed in as `ada` who is in the `drone-team` group: the
// list splits into her projects, her groups' and the rest she can see.
// Badges say who may see a project and where she may only view it; Edit,
// Project management happens inside the project, even for owners.
export const SharedProjects: Story = {
  args: {
    myHandle: "ada",
    groupHandles: ["drone-team"],
    buildInfo: { git_sha: "07265fb" },
    projects: [
      {
        ...sampleProject("ada/drone", "Drone", "2026-03-10T09:30:00.000Z"),
        role: "owner",
        visibility: "private",
      },
      {
        ...sampleProject(
          "drone-team/rover",
          "Rover",
          "2026-03-09T09:30:00.000Z",
        ),
        role: "editor",
        visibility: "internal",
      },
      {
        ...sampleProject(
          "grace/compiler",
          "Compiler",
          "2026-03-08T09:30:00.000Z",
        ),
        role: "viewer",
        visibility: "public",
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const title of [
      "Your projects",
      "Your groups' projects",
      "Other projects you can see",
    ]) {
      await expect(
        canvas.getByRole("heading", { name: title }),
      ).toBeInTheDocument();
    }
    await expect(canvas.getByText("Private")).toBeInTheDocument();
    await expect(canvas.getByText("Internal")).toBeInTheDocument();
    await expect(canvas.getByText("View only")).toBeInTheDocument();
    await expect(canvas.queryByRole("link", { name: "Edit" })).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: /^(Rename|Delete)$/ }),
    ).toBeNull();
    // The owner's namespace links to its page.
    await expect(canvas.getByRole("link", { name: "grace" })).toHaveAttribute(
      "href",
      expect.stringContaining("/projects/grace"),
    );
  },
};

const goto = fn(() => Promise.resolve());

// A click anywhere on a card opens its project, also beside its text, while
// the owner's namespace link and the name stay their own click targets.
export const CardOpensFromItsPadding: Story = {
  tags: ["no-vrt"],
  parameters: { sveltekit_experimental: { navigation: { goto } } },
  args: {
    projects: [
      sampleProject("local/drone", "Drone", "2026-03-10T09:30:00.000Z"),
      {
        ...sampleProject("ada/rover", "Rover", "2026-03-09T09:30:00.000Z"),
        visibility: "private",
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const [name, opened] of [
      ["Drone", "/projects/local/drone/overview"],
      ["Rover", "/projects/ada/rover/overview"],
    ] as const) {
      goto.mockClear();
      const card = canvas.getByText(name).closest("li");
      if (!card) throw new Error(`no card for ${name}`);
      for (const control of card.querySelectorAll("a, button")) {
        const box = control.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        await expect(control.contains(hit)).toBe(true);
      }
      const box = card.getBoundingClientRect();
      const padding = document.elementFromPoint(box.left + 8, box.top + 8);
      if (!padding) throw new Error("nothing at the card's corner");
      await userEvent.click(padding);
      await expect(goto).toHaveBeenCalledWith(opened);
    }
  },
};

// A list that does not load says so, and Try again loads it.
export const RetriesAFailedLoad: Story = {
  tags: ["no-vrt"],
  args: { projects: null, loading: null },
  beforeEach: () => listFailsOnce(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const notice = await canvas.findByTestId("load-failed");
    await userEvent.click(
      within(notice).getByRole("button", { name: "Try again" }),
    );
    await waitFor(() => expect(canvas.queryByTestId("load-failed")).toBeNull());
    await expect(
      canvas.getByRole("heading", { name: "Projects" }),
    ).toBeVisible();
  },
};
