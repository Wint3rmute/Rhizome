import { answerAppDialog, createNewProject } from "./helpers";
import { expect, type Page, test } from "./fixtures";

// Accounts in database mode (the default `rhizome web`): visitors work as
// guests with no sign-up, a one-time setup link printed to the server log
// makes the first admin, admins manage accounts, `rhizome users` makes
// sign-in links, and access tokens let MCP clients write as their owner.

/** Opens the navbar's account menu and returns its content. */
async function openAccountMenu(page: Page) {
  const menu = page.getByTestId("account-menu");
  await menu.getByRole("button").click();
  const content = menu.getByTestId("account-menu-content");
  await expect(content).toBeVisible();
  return content;
}

/** A JSON-RPC `initialize` for the MCP endpoint, as `token`. */
async function mcpInitialize(page: Page, token: string): Promise<number> {
  const response = await page.request.post("/mcp", {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "e2e", version: "1" },
      },
    },
  });
  return response.status();
}

test("a visitor's first change makes a guest account", async ({ page }) => {
  await page.goto("/");
  const button = page.getByTestId("account-menu").getByRole("button");
  await expect(button).toHaveAttribute("title", "Not signed in");

  const id = await createNewProject(page, "Drone");
  // The project lives in the guest account's namespace.
  const handle = id.split("/")[0] ?? "";
  expect(handle).toMatch(/^guest-[0-9a-f]{8}$/);

  const content = await openAccountMenu(page);
  await expect(content).toContainText(`@${handle}`);
  await expect(content.getByText("guest", { exact: true })).toBeVisible();
  // A guest cannot sign back in, so there is no way to sign out of it.
  await expect(content.getByRole("button", { name: "Sign out" })).toHaveCount(
    0,
  );
});

test("the setup link makes the first admin, who can deactivate accounts", async ({
  page,
  serverLog,
  rhizome,
}) => {
  await page.goto("/");
  let token = "";
  await expect
    .poll(() => {
      token = /\/setup#([0-9a-f]+)/.exec(serverLog.text)?.[1] ?? "";
      return token;
    })
    .not.toBe("");

  await page.goto(`/setup#${token}`);
  await page.getByLabel(/^Username/).fill("mateusz");
  await page.getByLabel("Display name").fill("Mateusz");
  await page.getByRole("button", { name: "Create the admin account" }).click();
  await expect(page).toHaveURL(/\/projects$/);

  const content = await openAccountMenu(page);
  await expect(content).toContainText("@mateusz");
  await expect(content.getByText("admin", { exact: true })).toBeVisible();

  // Another account, made with the CLI while the server runs.
  await rhizome("users", "add", "ada", "--name", "Ada Lovelace");
  const sidebar = page.getByRole("navigation", {
    name: "Application",
    exact: true,
  });
  await expect(
    sidebar.getByRole("link", { name: "Audit trail" }),
  ).toHaveAttribute("href", "/admin/events");
  await expect(
    sidebar.getByRole("link", { name: "Instance settings" }),
  ).toHaveAttribute("href", "/admin/settings");
  await sidebar.getByRole("link", { name: "Users", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/users$/);
  const ada = page.getByTestId("user-row").filter({ hasText: "@ada" });
  await ada.getByRole("button", { name: "Deactivate" }).click();
  await answerAppDialog(page);
  await expect(ada.getByText("deactivated")).toBeVisible();
  await expect(ada.getByRole("button", { name: "Reactivate" })).toBeVisible();
  expect(await rhizome("users", "list")).toMatch(/^ada\t.*deactivated/m);

  // The link worked once.
  await page.goto(`/setup#${token}`);
  await page.getByLabel(/^Username/).fill("someone");
  await page.getByLabel("Display name").fill("Someone");
  await page.getByRole("button", { name: "Create the admin account" }).click();
  await expect(page.getByRole("alert")).toContainText("not valid");
});

test("a sign-in link from the CLI signs a browser in", async ({
  page,
  rhizome,
}) => {
  await rhizome("users", "add", "ada", "--name", "Ada Lovelace");
  const link = (await rhizome("users", "sign-in-link", "ada")).trim();
  expect(link).toMatch(/^\/sign-in#[0-9a-f]+$/);

  await page.goto(link);
  await expect(page.getByTestId("sign-in-page")).toContainText("@ada");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(
    page.getByRole("alert").filter({ hasText: "Signed in as Ada Lovelace" }),
  ).toBeVisible();

  const content = await openAccountMenu(page);
  await expect(content).toContainText("@ada");
  await content.getByRole("button", { name: "Sign out" }).click();
  // The menu's trigger: its panel, with Sign out, may still be open while
  // the page moves on.
  await expect(
    page.getByTestId("account-menu").getByRole("button").first(),
  ).toHaveAttribute("title", "Not signed in");
});

test("signing out in one tab signs the others out", async ({
  page,
  context,
  rhizome,
}) => {
  await rhizome("users", "add", "ada", "--name", "Ada Lovelace");
  await page.goto((await rhizome("users", "sign-in-link", "ada")).trim());
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await createNewProject(page, "Drone");
  const trigger = (tab: Page) =>
    tab.getByTestId("account-menu").getByRole("button").first();
  await expect(trigger(page)).toHaveAttribute("title", /Ada Lovelace/);

  const other = await context.newPage();
  await other.goto("/projects");
  const content = await openAccountMenu(other);
  await content.getByRole("button", { name: "Sign out" }).click();
  await expect(trigger(other)).toHaveAttribute("title", "Not signed in");
  // The first tab hears of it, without a reload.
  await expect(trigger(page)).toHaveAttribute("title", "Not signed in");
});

test("an access token lets an MCP client in until it is revoked", async ({
  page,
}) => {
  await page.goto("/settings/tokens");
  await expect(page.getByTestId("no-tokens")).toBeVisible();
  // Without a token the MCP endpoint refuses outright.
  expect(await mcpInitialize(page, "rhz_pat_wrong")).toBe(401);

  await page.getByLabel("Name").fill("Claude Code");
  await page.getByRole("button", { name: "Create token" }).click();
  const secret = await page.getByLabel("The new token").inputValue();
  expect(secret).toMatch(/^rhz_pat_/);
  await expect(page.getByTestId("token-list")).toContainText("Claude Code");
  // Making a token made a guest account for it.
  await expect(
    page.getByTestId("account-menu").getByRole("button"),
  ).toHaveAttribute("title", /^Signed in as guest-/);
  expect(await mcpInitialize(page, secret)).toBe(200);

  await page.getByRole("button", { name: "Revoke" }).click();
  await answerAppDialog(page);
  await expect(page.getByTestId("no-tokens")).toBeVisible();
  expect(await mcpInitialize(page, secret)).toBe(401);
});

test("account and administration pages keep the same header geometry", async ({
  page,
  rhizome,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await rhizome("users", "add", "ada", "--name", "Ada", "--admin");
  await page.goto((await rhizome("users", "sign-in-link", "ada")).trim());
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/projects$/);

  const sidebar = page.getByRole("navigation", {
    name: "Application",
    exact: true,
  });
  let reference: { x: number; y: number; width: number } | undefined;
  for (const [section, title] of [
    ["Account", "Application settings"],
    ["Account", "Access tokens"],
    ["Administration", "Users"],
    ["Administration", "Audit trail"],
    ["Administration", "Instance settings"],
  ] as const) {
    await sidebar.getByRole("link", { name: title, exact: true }).click();
    const heading = page.getByRole("heading", {
      name: title,
      exact: true,
      level: 1,
    });
    await expect(heading).toBeVisible();
    const header = page.locator("header").filter({ has: heading });
    await expect(header).toContainText(section);
    const geometry = await header.evaluate((el) => {
      const { x, width } = el.getBoundingClientRect();
      const y = el.querySelector("h1")?.getBoundingClientRect().y;
      if (y === undefined) throw new Error("Missing page title");
      return { x, y, width };
    });
    reference ??= geometry;
    expect(geometry).toEqual(reference);
  }
});
