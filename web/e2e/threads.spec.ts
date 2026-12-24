import type { Browser } from "@playwright/test";
import { createFromExample } from "./helpers";
import { expect, type Locator, type Page, test } from "./fixtures";

// Threads on views and the inbox in database mode (proposal 0007, task
// 0007.7): a thread pinned to a node in Modeling, a mention that reaches the
// other person's inbox, their reply from the thread the inbox leads to, and
// the project's list of every thread.

type Rhizome = (...args: string[]) => Promise<string>;

/** Makes the account `handle` with the CLI and signs `page` in as it. */
async function signIn(
  page: Page,
  rhizome: Rhizome,
  handle: string,
  name: string,
  admin = false,
): Promise<void> {
  await rhizome(
    "users",
    "add",
    handle,
    "--name",
    name,
    ...(admin ? ["--admin"] : []),
  );
  const link = (await rhizome("users", "sign-in-link", handle)).trim();
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(
    page.getByRole("alert").filter({ hasText: `Signed in as ${name}` }),
  ).toBeVisible();
}

/** A second person, in their own browser context. */
async function otherPerson(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  return context.newPage();
}

/** The battery on the open diagram. */
function batteryOn(page: Page): Locator {
  return page
    .locator('[data-testid="diagram-node"][data-node-id$="/battery"]')
    .first();
}

/** Opens New comment on the battery; its popup and where the click landed. */
async function commentOnBattery(page: Page) {
  const battery = batteryOn(page);
  await expect(battery).toBeVisible();
  const box = await battery.boundingBox();
  if (!box) throw new Error("battery has no box");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
    button: "right",
  });
  await page.getByRole("menuitem", { name: "New comment" }).click();
  const form = page.getByTestId("thread-preview");
  await expect(form).toContainText("battery");
  return { form, box };
}

test("discusses a node in a thread and reaches a mentioned person's inbox", async ({
  page,
  browser,
  baseURL,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace", true);
  const grace = await otherPerson(browser, baseURL ?? "");
  await signIn(grace, rhizome, "grace", "Grace Hopper");
  const id = await createFromExample(page, /Quadcopter Drone/, "Quad");

  // Ada shows the threads in Modeling and pins one to the battery.
  await page.goto(`/projects/${id}/modeling/drone.hcl`);
  const battery = batteryOn(page);
  await expect(battery).toBeVisible();
  const panel = page.getByTestId("threads-panel");
  const toggle = page.getByRole("button", { name: "Threads", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toHaveCount(0);
  const { form } = await commentOnBattery(page);
  // The rich text editor is the default; completing a name puts the handle in
  // as the plain text the server reads mentions from.
  const editor = form.locator('[contenteditable="true"]');
  await editor.pressSequentially("Is this big enough for 20 minutes, @gra");
  await form.getByRole("option", { name: /@grace/ }).click();
  await form.getByRole("button", { name: "Switch to Markdown" }).click();
  await expect(form.getByLabel("Comment")).toHaveValue(
    "Is this big enough for 20 minutes, @grace",
  );
  await form.getByRole("button", { name: "Switch to rich text" }).click();
  await expect(editor).toContainText("@grace");
  await form.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByTestId("thread-preview")).toContainText(
    "Is this big enough for 20 minutes",
  );
  const pin = page.getByTestId("thread-pin");
  await expect(pin).toHaveCount(1);
  await expect(page.getByTestId("thread-pin-outline")).toHaveAttribute(
    "rx",
    "10",
  );
  const outline = page.getByTestId("thread-pin-outline");
  const component = page.getByTestId("diagram-node-box").first();
  await expect(outline).toHaveAttribute(
    "stroke-width",
    (await component.getAttribute("stroke-width")) ?? "",
  );
  // The open discussion's pin takes the accent; closed, it is a plain line.
  await expect(outline).toHaveAttribute("stroke", "var(--accent)");
  await expect(pin).not.toHaveAttribute("data-outdated");
  await page.keyboard.press("Escape");
  await expect(outline).toHaveAttribute("stroke", "var(--line-strong)");

  // Grace's bell counts the mention; it leads to the thread.
  await grace.goto(`/projects/${id}/overview`);
  const inbox = grace.getByTestId("inbox");
  await expect(inbox.getByTestId("inbox-unread")).toHaveText("1");
  await inbox.getByRole("button", { name: /Notifications/ }).click();
  const item = inbox.getByTestId("inbox-item");
  await expect(item).toContainText("Ada Lovelace mentioned you");
  await item.click();
  await expect(grace).toHaveURL(new RegExp(`/projects/${id}/modeling`));
  await grace.getByRole("button", { name: "Open in sidebar" }).click();
  await expect(grace.getByTestId("thread-pin")).toHaveCSS("cursor", "pointer");
  const thread = grace.getByTestId("thread-view");
  await expect(thread).toContainText("Is this big enough for 20 minutes");

  // She replies while nobody holds the lock for her; Ada resolves it.
  await thread.getByLabel("Comment").fill("Yes, with margin to spare.");
  await thread.getByRole("button", { name: "Reply" }).click();
  await expect(thread.getByTestId("thread-comment")).toHaveCount(2);

  await page.reload();
  const marker = page.getByTestId("thread-pin");
  await expect(page.getByTestId("thread-pin-initials")).toHaveText("AL");
  const initials = page.getByTestId("thread-pin-initials");
  expect(Number(await initials.getAttribute("y"))).toBeCloseTo(2.78);
  await expect(page.getByTestId("thread-pin-count")).toHaveAttribute("y", "10");
  await expect(page.getByTestId("thread-pin-count")).toHaveText("2");
  await marker.click();
  const preview = page.getByTestId("thread-preview");
  await expect(preview).toContainText("Yes, with margin to spare.");
  await expect(async () => {
    const pinBox = await marker.boundingBox();
    if (!pinBox) throw new Error("Missing thread pin");
    const connector = await preview.evaluate((panel) => {
      const line = getComputedStyle(panel, "::before");
      const top =
        panel.getBoundingClientRect().top +
        panel.clientTop +
        parseFloat(line.top);
      return {
        top,
        bottom: top + parseFloat(line.height),
        width: parseFloat(line.width),
      };
    });
    const stroke = await outline.evaluate((node) => {
      const matrix = (node as SVGGraphicsElement).getScreenCTM();
      if (!matrix) throw new Error("Missing pin transform");
      return parseFloat(getComputedStyle(node).strokeWidth) * matrix.a;
    });
    expect(connector.width).toBeCloseTo(stroke, 1);
    const panelBox = await preview.boundingBox();
    if (!panelBox) throw new Error("Missing thread preview");
    const gap =
      panelBox.y < pinBox.y
        ? pinBox.y - connector.bottom
        : connector.top - (pinBox.y + pinBox.height);
    expect(Math.abs(gap)).toBeLessThan(2);
  }).toPass();
  await expect(page.getByTestId("thread-view")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(preview).not.toBeVisible();

  // She answers straight from the pin. Writing keeps a hovered discussion
  // open, and an unsent reply survives closing it.
  await page.mouse.move(0, 0);
  await marker.hover();
  const reply = preview.locator('[contenteditable="true"]');
  await reply.click();
  await expect(preview.getByRole("button", { name: "Bold" })).toBeVisible();
  await expect(
    preview.getByRole("button", { name: "Switch to Markdown" }),
  ).toBeVisible();
  await reply.pressSequentially("Then ship");
  await page.mouse.move(0, 0);
  // Longer than the hover-close grace period.
  await page.waitForTimeout(500);
  await expect(preview).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(preview).not.toBeVisible();
  await marker.click();
  await expect(reply).toHaveText("Then ship");
  await reply.press("End");
  await reply.pressSequentially(" it.");
  await preview.getByRole("button", { name: "Reply" }).click();
  await expect(preview.getByRole("article")).toHaveCount(3);
  await expect(preview).toContainText("Then ship it.");
  await expect(reply).toHaveText("");
  await expect(reply).toBeFocused();
  await expect(page.getByTestId("thread-pin-count")).toHaveText("3");
  await page.keyboard.press("Escape");

  await marker.click();
  await preview.getByRole("button", { name: "Open in sidebar" }).click();
  await expect(preview).not.toBeVisible();
  const mine = page.getByTestId("thread-view");
  await expect(mine).toContainText("Yes, with margin to spare.");
  await mine.getByRole("button", { name: "Resolve" }).click();
  await expect(mine).toContainText("Resolved");
  await expect(marker).toHaveCount(0);
  const showResolved = panel.getByRole("checkbox", { name: "Show resolved" });
  await showResolved.check();
  await expect(marker).toHaveAttribute("data-resolved", "true");
  await showResolved.uncheck();
  await showResolved.check();
  await expect(marker).toHaveCount(1);
  await showResolved.uncheck();
  await expect(marker).toHaveCount(0);

  await panel.getByRole("button", { name: "Close threads sidebar" }).click();
  await expect(panel).toHaveCount(0);
  await expect(marker).toHaveCount(0);
  await page.reload();
  await expect(battery).toBeVisible();
  await expect(marker).toHaveCount(0);

  // The project's Threads page lists it under its view.
  await page.goto(`/projects/${id}/overview`);
  await page.getByRole("link", { name: "Threads" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/threads$`));
  await page.getByText(/Show 1 resolved/).click();
  await expect(page.getByTestId("project-thread-row")).toContainText(
    "Is this big enough for 20 minutes",
  );

  // Ada's own inbox has Grace's reply.
  await expect(page.getByTestId("inbox-unread")).toHaveText("1");

  // A direct link still opens the discussion without a resolved pin.
  await page.getByTestId("project-thread-row").click();
  await expect(preview).toContainText("Resolved");
  await expect(marker).toHaveCount(0);
  await preview.getByRole("button", { name: "Reopen" }).click();
  await expect(marker).toBeVisible();
});

test("moves, shows and hides a thread's pin", async ({ page, rhizome }) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace", true);
  const id = await createFromExample(page, /Quadcopter Drone/, "Quad");
  await page.goto(`/projects/${id}/modeling/drone.hcl`);
  const { form, box } = await commentOnBattery(page);
  await form.getByLabel("Comment").fill("Is this big enough?");
  await form.getByRole("button", { name: "Comment", exact: true }).click();
  const marker = page.getByTestId("thread-pin");
  await expect(marker).toHaveCount(1);

  const outline = page.getByTestId("thread-pin-outline");
  const preview = page.getByTestId("thread-preview");
  const panel = page.getByTestId("threads-panel");
  const toggle = page.getByRole("button", { name: "Threads", exact: true });
  const showResolved = panel.getByRole("checkbox", { name: "Show resolved" });
  await page.keyboard.press("Escape");

  // Hovering a pin opens its discussion; moving away closes it again.
  await page.mouse.move(0, 0);
  await marker.hover();
  await expect(preview).toBeVisible();
  await expect(outline).toHaveAttribute("stroke", "var(--accent)");
  await page.mouse.move(0, 0);
  await expect(preview).not.toBeVisible();

  // Moving the pin off the battery detaches it. Reload before dragging
  // back so this also checks that the new world position was saved.
  async function dragTo(x: number, y: number) {
    await marker.hover();
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
    await page.mouse.up();
  }
  const stage = await page.getByTestId("diagram-canvas").boundingBox();
  if (!stage) throw new Error("Missing diagram");
  await dragTo(stage.x + 16, stage.y + stage.height / 2);
  await expect(marker).toHaveAttribute("data-anchor", "point");
  await expect(preview).not.toBeVisible();
  await page.reload();
  await expect(marker).toHaveAttribute("data-anchor", "point");
  await dragTo(box.x + box.width / 2, box.y + box.height / 2);
  await expect(marker).toHaveAttribute("data-anchor", "node");
  await expect(preview).not.toBeVisible();

  const palette = page.getByTestId("command-palette");
  const search = palette.getByTestId("command-palette-input");

  await page.goto(`/projects/${id}/modeling`);
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(marker).toBeVisible();
  await toggle.click();
  await expect(marker).toHaveCount(0);
  async function toggleSidebar() {
    await page.keyboard.press("Control+k");
    await search.fill("Toggle threads sidebar");
    await palette
      .getByTestId("command-palette-option")
      .filter({ hasText: "Toggle threads sidebar" })
      .click();
  }
  await toggleSidebar();
  await expect(panel).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggleSidebar();
  await expect(panel).toHaveCount(0);
  await expect(marker).toHaveCount(0);
  await toggle.click();
  await expect(marker).toBeVisible();
  // The pin and model use the same camera. Zoom about an off-centre
  // point so the pin must translate as well as scale.
  const canvas = outline.locator(`xpath=ancestor::*[local-name()="svg"][1]`);
  const before = await canvas.getAttribute("viewBox");
  const bounds = await outline.boundingBox();
  if (!bounds) throw new Error("Missing thread pin");
  const clientX = Math.round(bounds.x - 20);
  const clientY = Math.round(bounds.y - 20);
  await marker.dispatchEvent("wheel", { deltaY: -100, clientX, clientY });
  await expect(canvas).not.toHaveAttribute("viewBox", before ?? "");
  const after = await outline.boundingBox();
  if (!after) throw new Error("Missing zoomed pin");
  expect(after.width).toBeCloseTo(bounds.width * 1.1, 1);
  expect(after.x).toBeCloseTo(clientX + (bounds.x - clientX) * 1.1, 1);
  expect(after.y).toBeCloseTo(clientY + (bounds.y - clientY) * 1.1, 1);
  const stroke = await outline.evaluate((node) => {
    const matrix = (node as SVGGraphicsElement).getScreenCTM();
    if (!matrix) throw new Error("Missing pin transform");
    return parseFloat(getComputedStyle(node).strokeWidth) * matrix.a;
  });
  expect((await marker.boundingBox())?.width).toBeCloseTo(
    after.width - stroke,
    1,
  );

  // Reverse a fade without losing the pin or opening management.
  await toggle.click();
  await toggle.click();
  await expect(marker).toBeVisible();
  await expect(panel).toHaveCount(0);
  await marker.click({ button: "right" });
  await page.getByRole("menuitem", { name: "New comment" }).click();
  await expect(form.filter({ hasText: "battery" })).toBeVisible();
  await expect(marker).toHaveCount(2);
  // Closed before anything is written, it leaves nothing behind.
  await page.keyboard.press("Escape");
  await expect(marker).toHaveCount(1);
  await marker.click();
  await preview.getByRole("button", { name: "Resolve" }).click();
  await expect(marker).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await toggleSidebar();
  await showResolved.check();
  await expect(marker).toHaveAttribute("data-resolved", "true");
  await toggleSidebar();
  await marker.click();
  await preview.getByRole("button", { name: "Reopen" }).click();
  await expect(marker).not.toHaveAttribute("data-resolved");
  await expect(panel).toHaveCount(0);
});

test("a new comment reaches another person's diagram and bell at once", async ({
  page,
  browser,
  baseURL,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace", true);
  const grace = await otherPerson(browser, baseURL ?? "");
  await signIn(grace, rhizome, "grace", "Grace Hopper");
  const id = await createFromExample(page, /Quadcopter Drone/, "Quad");
  const view = `/projects/${id}/modeling/drone.hcl`;

  // Grace has the same diagram open, with nothing to read yet.
  await grace.goto(view);
  await expect(batteryOn(grace)).toBeVisible();
  await expect(grace.getByTestId("thread-pin")).toHaveCount(0);
  await expect(grace.getByTestId("inbox-unread")).toHaveCount(0);

  await page.goto(view);
  const { form } = await commentOnBattery(page);
  await form.getByLabel("Comment").fill("Heavier battery, @grace?");
  await form.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByTestId("thread-pin")).toHaveCount(1);

  // No reload and no poll: the socket brings both within a second.
  await expect(grace.getByTestId("thread-pin")).toHaveCount(1, {
    timeout: 1_000,
  });
  await expect(grace.getByTestId("inbox-unread")).toHaveText("1", {
    timeout: 1_000,
  });
});

/** A comment by Ada on the battery, with its discussion open on the diagram. */
async function openDiscussion(page: Page, rhizome: Rhizome) {
  await signIn(page, rhizome, "ada", "Ada Lovelace", true);
  const id = await createFromExample(page, /Quadcopter Drone/, "Quad");
  await page.goto(`/projects/${id}/modeling/drone.hcl`);
  const { form } = await commentOnBattery(page);
  await form.getByLabel("Comment").fill("Is this big enough?");
  await form.getByRole("button", { name: "Comment", exact: true }).click();
  const preview = page.getByTestId("thread-preview");
  await expect(preview).toContainText("Is this big enough?");
  return {
    preview,
    marker: page.getByTestId("thread-pin"),
    box: preview.getByLabel("Comment"),
    send: preview.getByRole("button", { name: "Reply" }),
  };
}

test("sends a reply once, however its discussion is closed and opened", async ({
  page,
  rhizome,
}) => {
  const { preview, marker, box, send } = await openDiscussion(page, rhizome);
  // Replies wait for the test to let them go, or to fail them.
  const waiting: ((fail: boolean) => void)[] = [];
  await page.route(/\/threads\/\d+\/comments$/, async (route) => {
    const fail = await new Promise<boolean>((resolve) => {
      waiting.push(resolve);
    });
    if (fail) await route.fulfill({ status: 503, body: "Try again later" });
    else await route.continue();
  });
  const answer = async (fail: boolean) => {
    await expect.poll(() => waiting.length).toBe(1);
    waiting.pop()?.(fail);
  };
  async function reopen() {
    await page.keyboard.press("Escape");
    await expect(preview).not.toBeVisible();
    await marker.click();
    await expect(preview).toBeVisible();
  }

  // Closed and opened again while it is on its way: it cannot go out twice,
  // and what is written meanwhile stays.
  await box.fill("First reply");
  await send.click();
  await reopen();
  await expect(preview).toContainText("Sending");
  await box.fill("Second reply");
  await expect(send).toBeDisabled();
  await answer(false);
  await expect(preview.getByRole("article")).toHaveCount(2);
  await expect(preview.getByRole("article").last()).toContainText(
    "First reply",
  );
  await expect(box).toHaveText("Second reply");

  // It fails while closed: the discussion says so and still has the text.
  await send.click();
  await page.keyboard.press("Escape");
  await expect(preview).not.toBeVisible();
  await answer(true);
  await marker.click();
  await expect(preview.getByRole("alert")).toContainText("Try again later");
  await expect(box).toHaveText("Second reply");
  await send.click();
  await answer(false);
  await expect(preview.getByRole("article")).toHaveCount(3);
  await expect(preview.getByRole("alert")).toHaveCount(0);
  await expect(box).toHaveText("");
  await page.reload();
  await expect(page.getByTestId("thread-pin-count")).toHaveText("3");
});

test("mentions someone from a discussion on the diagram", async ({
  page,
  rhizome,
}) => {
  await rhizome("users", "add", "grace", "--name", "Grace Hopper");
  const { preview, box } = await openDiscussion(page, rhizome);
  const canvas = page.getByTestId("thread-pin-outline");
  const option = preview.getByRole("option", { name: /@grace/ });
  const placed = await canvas.boundingBox();

  for (const mode of ["rich", "markdown"]) {
    if (mode === "markdown")
      await preview.getByRole("button", { name: "Switch to Markdown" }).click();
    const text = async (expected: string) => {
      if (mode === "rich") await expect(box).toHaveText(expected);
      else await expect(box).toHaveValue(expected);
    };
    await box.fill("");
    await box.pressSequentially("@gr");
    await option.click();
    await text("@grace ");
    await expect(box).toBeFocused();

    await box.fill("");
    await box.pressSequentially("@gr");
    await expect(option).toBeVisible();
    // Escape closes the list, not the discussion.
    await page.keyboard.press("Escape");
    await expect(option).toHaveCount(0);
    await expect(preview).toBeVisible();
    await box.pressSequentially("a");
    await expect(option).toBeVisible();
    await page.keyboard.press("Enter");
    await text("@grace ");
  }
  // None of it reached the diagram underneath.
  expect(await canvas.boundingBox()).toEqual(placed);
  await expect(preview).toBeVisible();
});

test("comments on what is under the pointer with C", async ({
  page,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace", true);
  const id = await createFromExample(page, /Quadcopter Drone/, "Quad");
  await page.goto(`/projects/${id}/modeling/drone.hcl`);

  const battery = batteryOn(page);
  await expect(battery).toBeVisible();
  const box = await battery.boundingBox();
  if (!box) throw new Error("battery has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press("c");

  const form = page.getByTestId("thread-preview");
  await expect(form).toContainText("battery");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const pin = page.getByTestId("thread-pin");
  await expect(pin).toHaveCount(1);
  // Only the box, ready to type in.
  await expect(form.getByRole("article")).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Resolve" })).toHaveCount(0);
  const editor = form.getByLabel("Comment");
  await expect(editor).toBeFocused();
  await page.keyboard.type("Is this");

  // Closing the popup keeps what was written, on its pin.
  await page.keyboard.press("Escape");
  await expect(form).not.toBeVisible();
  await pin.click();
  await expect(editor).toHaveText("Is this");
  await page.keyboard.type(" enough?");
  await page.keyboard.press("Control+Enter");

  // The same popup goes on as the thread's, ready for a reply.
  await expect(form.getByRole("article")).toHaveText(/Is this enough\?/);
  await expect(form.getByRole("button", { name: "Reply" })).toBeVisible();
  await expect(editor).toHaveText("");
  await expect(editor).toBeFocused();
  await expect(pin).toHaveCount(1);

  // One can also be thrown away. C right after the popup closes, before the
  // browser reports the closing, still starts in the new thread's box.
  await page.mouse.move(box.x + 8, box.y + 8);
  await form.evaluate((popup) => {
    popup.hidePopover();
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "c", bubbles: true }),
    );
  });
  await expect(pin).toHaveCount(2);
  await expect(editor).toBeFocused();
  await page.keyboard.type("Never mind");
  await form.getByRole("button", { name: "Discard" }).click();
  await expect(pin).toHaveCount(1);
});
