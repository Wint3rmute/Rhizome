import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, within } from "storybook/test";
import EmbedLinksPanel from "./EmbedLinksPanel.svelte";
import { EmbedLinksClient, type EmbedLink } from "../../embeds/embeds";
import { HistoryClient } from "../../history/history";
import { fakeEmbedLink, fakeEmbedServer } from "../../testing/fakeEmbedServer";
import {
  fakeBaseline,
  fakeHistoryServer,
} from "../../testing/fakeHistoryServer";

// The embed links of one view, as the Embed dialog shows them to Editors in
// database mode, over fake servers: making a link of the latest state or a
// baseline, its link and <iframe> code shown once, and the list with last
// use, expiry and Revoke.
const EMBED_URL = "https://rhizome.example/projects/ada/drone/embed/drone.hcl";
const pdr = fakeBaseline("PDR", 12);

const latest = fakeEmbedLink(1, "drone", {
  lastUsedAt: "2026-12-14T09:30:00.000Z",
});
const reviewed = fakeEmbedLink(2, "drone", {
  baseline: "pdr",
  expiresAt: "2027-03-01T00:00:00.000Z",
});
const expired = fakeEmbedLink(3, "drone", {
  expiresAt: "2026-12-01T00:00:00.000Z",
});
const otherView = fakeEmbedLink(4, "power");

function clientFor(links: EmbedLink[], embedLinks = true): EmbedLinksClient {
  return new EmbedLinksClient({
    fetch: fakeEmbedServer({ links, embedLinks }).fetch,
    headers: () => ({}),
  });
}

const historyClient = new HistoryClient({
  fetch: fakeHistoryServer({ baselines: [pdr] }).fetch,
  headers: () => ({}),
});

const meta = {
  title: "Components/Embeds/EmbedLinksPanel",
  component: EmbedLinksPanel,
  parameters: {
    layout: "padded",
  },
  args: {
    projectId: "ada/drone",
    view: "drone",
    embedUrl: EMBED_URL,
    historyClient,
    baselines: [pdr],
  },
} satisfies Meta<typeof EmbedLinksPanel>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Right after making a link: its URL and <iframe> code are on show once,
 * above the view's links (another view's link is left out).
 */
export const JustCreated: Story = {
  args: {
    client: clientFor([latest, reviewed, expired, otherView]),
    links: [latest, reviewed, expired, otherView],
    created: { token: "rhz_share_9f3a61c2e4b7", link: latest },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("The new embed link")).toHaveValue(
      `${EMBED_URL}#share=rhz_share_9f3a61c2e4b7`,
    );
    const list = within(canvas.getByTestId("embed-link-list"));
    await expect(list.getAllByRole("listitem")).toHaveLength(3);
    await expect(list.getByText("Baseline PDR")).toBeInTheDocument();
    await expect(list.getByText("Expired")).toBeInTheDocument();
  },
};

/** Making a link pinned to a baseline adds it to the list. */
export const CreateLink: Story = {
  // Ends in the same layout as JustCreated: no new pixels.
  tags: ["no-vrt"],
  args: {
    client: clientFor([]),
    links: [],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.selectOptions(canvas.getByLabelText("Shows"), "pdr");
    await userEvent.selectOptions(canvas.getByLabelText("Expires"), "30");
    await userEvent.click(
      canvas.getByRole("button", { name: "Create embed link" }),
    );
    await expect(
      await canvas.findByLabelText("The new embed link"),
    ).toHaveValue(`${EMBED_URL}#share=rhz_share_0001`);
    const list = within(await canvas.findByTestId("embed-link-list"));
    await expect(list.getByText("Baseline PDR")).toBeInTheDocument();
  },
};

/** An admin turned embed links off: no link can be made. */
export const TurnedOff: Story = {
  args: {
    enabled: false,
    client: clientFor([latest], false),
    links: [latest],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "An admin turned embed links off",
    );
    await expect(canvas.queryByTestId("new-embed-link-form")).toBeNull();
  },
};
