import { expect, test, type Page } from "@playwright/test";
import { createNewProject, replaceModel, storedFiles } from "./helpers";

// The Node Inspector edits a component's tags as chips, like the view
// filter: Space or Comma adds one, the chip's ✕ removes it, and each change is
// written to the model at once. Tags used elsewhere in the model are
// suggested, and picking one adds it straight away.
const MODEL = `component "sensor" {
  leaf = true
  tags = ["power"]
}

component "antenna" {
  leaf = true
  tags = ["radio", "power"]
}

system "rig" {
  instance "probe" { source = "sensor" }
}
`;

async function modelText(page: Page): Promise<string> {
  const files = await storedFiles(page);
  return files["main.hcl"] ?? files["system.hcl"] ?? "";
}

test("component tags are edited as chips in the Node Inspector", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E tag chips");
  await replaceModel(page, MODEL);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const tree = page.getByTestId("modeling-pane-right");
  await tree
    .locator("li", { hasText: "probe" })
    .first()
    .getByRole("checkbox")
    .check();
  await tree.getByRole("button", { name: "probe", exact: true }).click();

  const input = page.locator("#comp-tags-input");
  const field = page.getByTestId("tag-input").filter({ has: input });
  await expect(field.getByTestId("tag-chip")).toHaveText(["power ✕"]);

  await input.fill("video");
  await input.press("Space");
  await input.fill("motor");
  await input.press(",");
  await expect(input).toHaveValue("");
  await expect(field.getByTestId("tag-chip")).toHaveText([
    "power ✕",
    "video ✕",
    "motor ✕",
  ]);
  await expect
    .poll(() => modelText(page))
    .toMatch(/tags\s*=\s*\["power", "video", "motor"\]/);

  await field.getByRole("button", { name: "Remove tag power" }).click();
  await expect(field.getByTestId("tag-chip")).toHaveText([
    "video ✕",
    "motor ✕",
  ]);
  await expect
    .poll(() => modelText(page))
    .toMatch(/tags\s*=\s*\["video", "motor"\]/);

  // A suggestion is added by clicking it, with no Space or Enter after.
  await input.fill("ra");
  await field.getByRole("option", { name: "radio" }).click();
  await expect(field.getByTestId("tag-chip")).toHaveText([
    "video ✕",
    "motor ✕",
    "radio ✕",
  ]);
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();

  // Or by arrowing to it and pressing Enter.
  await input.press("ArrowDown");
  await expect(field.getByRole("option", { name: "power" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await input.press("Enter");
  await expect(field.getByTestId("tag-chip")).toHaveText([
    "video ✕",
    "motor ✕",
    "radio ✕",
    "power ✕",
  ]);
  await expect
    .poll(() => modelText(page))
    .toMatch(/tags\s*=\s*\["video", "motor", "radio", "power"\]/);
});
