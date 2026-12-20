import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import CommentBody from "./CommentBody.svelte";

// A comment's Markdown as readers see it. Comments come from other people, so
// nothing in one may make the reader's browser fetch a URL of the author's
// choosing.
const meta = {
  title: "Components/Threads/CommentBody",
  component: CommentBody,
} satisfies Meta<typeof CommentBody>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Images, raw HTML media and scripts leave no element behind. */
export const NoRemoteContent: Story = {
  tags: ["no-vrt"],
  args: {
    body: [
      "Check **this** [link](https://example.com).",
      "",
      "![tracker](https://tracker.example/pixel.png)",
      "",
      '<img src="https://tracker.example/raw.png" onerror="alert(1)">',
      "",
      '<video src="https://tracker.example/v.mp4"></video>',
    ].join("\n"),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement).getByTestId("comment-body");
    await expect(body.querySelector("strong")).not.toBeNull();
    await expect(
      body.querySelector("a[href='https://example.com']"),
    ).not.toBeNull();
    await expect(body.querySelector("img, video, picture, source")).toBeNull();
    await expect(body.innerHTML).not.toContain("tracker.example/pixel");
  },
};
