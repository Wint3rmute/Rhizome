import { expect, test } from "./fixtures";
import { createNewProject, replaceModel, seedView } from "./helpers";

const model = `component "sensor" {
  leaf = true
  port "p" { protocol = "unknown" }
}
system "home" {
  instance "left" { source = "sensor" }
  instance "right" { source = "sensor" }
  instance "spare" { source = "sensor" }
  connection "wire" {
    from = "left/p"
    to = "right/p"
  }
}
`;
const view = `view "main" {
  system = "home"
  node "home/left" {
    x = 0
    y = 0
  }
  node "home/right" {
    x = 400
    y = 0
  }
  node "home/spare" {
    x = 0
    y = 200
  }
}
`;

test("a component and its connection both explain a port warning", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E hover diagnostics");
  await replaceModel(page, model);
  await seedView(page, id, "main.hcl", view);
  await page.goto(`/projects/${id}/modeling/main.hcl`);
  const canvas = page.getByTestId("diagram-canvas");
  const node = (name: string) =>
    canvas.locator(`[data-testid="diagram-node"][data-node-id="home/${name}"]`);
  const card = page.getByTestId("diagram-diagnostics");
  await expect(
    node("left").getByTestId("diagram-diagnostic-indicator"),
  ).toBeVisible();
  await node("left").hover();
  await expect(card).toContainText("W014");
  await expect(card.locator(".popup-header")).toHaveText("left");
  await expect(card.getByTestId("diagnostic-location")).toHaveCount(0);
  await expect(card).not.toContainText("W010");
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();

  await node("spare").hover();
  await expect(card).toContainText("W003");
  await expect(card).toContainText("W010");

  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await canvas.getByTestId("diagram-connection-label").hover();
  await expect(card).toContainText("W019");
  await expect(card).toContainText("W014");
  await expect(card).not.toContainText("W010");
  await expect(card).not.toContainText("W003");
  await expect(card.locator(".popup-header")).toHaveText("wire");
  await expect(card.getByTestId("diagnostic-location")).toHaveCount(0);
  const link = card.getByRole("link", { name: "W014" }).first();
  await link.hover();
  await expect(link).toHaveAttribute("href", /\/SPEC\/diagnostics\/W014\.md$/);
  await card.getByRole("button", { name: "Close diagnostics" }).click();
  await expect(card).toBeHidden();
});
