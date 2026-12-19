import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser, BrowserContext } from "@playwright/test";
import { answerAppDialog, createFromExample } from "./helpers";
import { expect, type Page, test } from "./fixtures";

// Embed links in database mode (proposal 0007, task 0007.8): an Editor
// makes a link to one view of a private project, another site embeds it in
// an iframe and shows the view without anyone signing in, the token reads
// nothing else, and revoking the link (or an admin turning embed links off)
// stops it.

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

/**
 * Another site, which embeds `src()` in an iframe: a server of its own,
 * reached as `localhost` while Rhizome is `127.0.0.1`, so the iframe is a
 * cross-site one. (A page Playwright made up would count as a public site,
 * which Chromium's local network checks keep from framing a local server.)
 */
async function embedder(src: () => string): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html><title>Wiki</title><h1>Design review</h1>
      <iframe src="${src()}" width="900" height="600"></iframe>`);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${String(port)}/review`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** A browser of someone who never signed in. */
async function visitorContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.route("**/api/sentry*", (route) =>
    route.fulfill({ status: 200, body: "{}" }),
  );
  return context;
}

/** Makes an embed link from the open Explore page's embed dialog. */
async function makeLink(page: Page): Promise<string> {
  const panel = page.getByTestId("embed-links");
  await panel.getByRole("button", { name: "Create embed link" }).click();
  const url = await panel.getByLabel("The new embed link").inputValue();
  expect(url).toMatch(/\/embed\/drone\.hcl#share=rhz_share_[0-9a-f]+$/);
  return url;
}

test("an embed link shows a private view in a cross-site iframe until revoked", async ({
  page,
  browser,
  baseURL,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace", true);
  const id = await createFromExample(page, /Quadcopter Drone/, "Drone");
  expect(id).toBe("ada/drone");
  await page.goto(`/projects/${id}/settings`);
  const private_ = page.getByRole("radio", { name: /Private/ });
  await private_.check();
  await expect(private_).toBeChecked();

  // Ada makes an embed link to the drone view from Modeling.
  await page.goto(`/projects/${id}/modeling/drone.hcl`);
  await page
    .getByTestId("modeling-pane-right")
    .getByRole("button", { name: /embed diagram/i })
    .click();
  const url = await makeLink(page);
  await expect(page.getByTestId("embed-link-list")).toContainText("Latest");

  // Another site embeds it; nobody there is signed in.
  let embedded = url;
  const site = await embedder(() => embedded);
  const visitor = await visitorContext(browser);
  const wiki = await visitor.newPage();
  await wiki.goto(site.url);
  const frame = wiki.frameLocator("iframe");
  await expect(
    frame.getByRole("link", { name: /battery, no detailed view/i }),
  ).toBeVisible();

  // Without the token the same page shows nothing of the private project.
  const plain = await visitor.newPage();
  await plain.goto(`${baseURL ?? ""}/projects/${id}/embed/drone.hcl`);
  await expect(plain.getByText("This embed link does not work")).toBeVisible();

  // The token reads the view and main.hcl, nothing else of the project.
  const token = url.split("#share=")[1] ?? "";
  const bearer = { authorization: `Bearer ${token}` };
  const shown = await visitor.request.get(`${baseURL ?? ""}/api/embed`, {
    headers: bearer,
  });
  expect(shown.status()).toBe(200);
  const paths = ((await shown.json()) as { files: { path: string }[] }).files
    .map((file) => file.path)
    .filter((path) => path.endsWith(".hcl") || path.endsWith(".md"));
  expect(paths).toEqual(["main.hcl", "views/drone.hcl"]);
  for (const route of ["files", "state", "threads", "embed-links"]) {
    const refused = await visitor.request.get(
      `${baseURL ?? ""}/api/projects/${id}/${route}`,
      { headers: bearer },
    );
    expect(refused.status(), route).toBe(404);
  }

  // Revoking the link stops the embed.
  await page
    .getByTestId("embed-link-list")
    .getByRole("button", { name: "Revoke" })
    .click();
  await answerAppDialog(page);
  await expect(page.getByTestId("embed-link-list")).toHaveCount(0);
  await wiki.reload();
  await expect(frame.getByText("This embed link does not work")).toBeVisible();

  // An admin turning embed links off stops every link; on again, it works.
  embedded = await makeLink(page);
  await page.goto("/admin/settings");
  const toggle = page.getByRole("checkbox", { name: "Embed links" });
  await toggle.uncheck();
  await expect(page.getByText("Embed links are off.")).toBeVisible();
  await wiki.reload();
  await expect(frame.getByText("This embed link does not work")).toBeVisible();
  await toggle.check();
  await expect(page.getByText("Embed links are on.")).toBeVisible();
  await wiki.reload();
  await expect(
    frame.getByRole("link", { name: /battery, no detailed view/i }),
  ).toBeVisible();
  await visitor.close();
  await site.close();
});
