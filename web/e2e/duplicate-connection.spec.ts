import { expect, test } from "./fixtures";
import {
  createNewProject,
  openSeededConnections,
  storedFiles,
} from "./helpers";

// Two connections with the same name: the dialog must refuse the second one
// with a message instead of letting it through (or worse, replacing the
// first). Drives the real canvas flow — drag handle to node, "New connection"
// dialog — and reads the model file back, so it pins the outcome, not the
// control.
test("a duplicate connection name is refused in the dialog", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E duplicate connection");

  // Three placed components and a first connection, seeded: the drag below
  // is what the test is about.
  await openSeededConnections(
    page,
    id,
    ["conn-a", "conn-b", "conn-c"],
    [{ name: "test-connection", from: "conn-a", to: "conn-b" }],
  );

  const canvas = page.getByTestId("diagram-canvas");

  // The tree panel selects nodes by row click (canvas clicks hit the
  // topmost of the stacked nodes, so it cannot address each one).
  const treeRow = (name: string) =>
    page
      .getByTestId("modeling-pane-right")
      .getByRole("button", { name, exact: true });

  async function nodeCenter(name: string): Promise<{ x: number; y: number }> {
    const box = await canvas
      .getByText(name, { exact: true })
      .first()
      .boundingBox();
    if (!box) throw new Error(`no box for ${name}`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  async function dragConnect(from: string, to: string): Promise<void> {
    // Side handles render on the selected node only: selecting via the
    // tree row makes them the only handles on the canvas.
    await treeRow(from).click();
    const handle = canvas.getByTestId("diagram-side-handle").first();
    await expect(handle).toBeVisible();
    const handleBox = await handle.boundingBox();
    if (!handleBox) throw new Error(`no handle box for ${from}`);
    const end = await nodeCenter(to);
    await page.mouse.move(
      handleBox.x + handleBox.width / 2,
      handleBox.y + handleBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    await page.mouse.up();
  }

  // The same name for a second connection: refused with a message naming
  // the clash, Create stays disabled, and the model keeps exactly the first
  // connection.
  await dragConnect("conn-c", "conn-b");
  const dialog = page.getByTestId("new-connection-modal");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("new-connection-name").fill("test-connection");
  await expect(dialog.getByTestId("new-connection-problem")).toContainText(
    "already exists",
  );
  await expect(dialog.getByTestId("new-connection-create")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const files = await storedFiles(page);
  const model = files["main.hcl"] ?? files["main.hcl"] ?? "";
  const occurrences = model.split('connection "test-connection"').length - 1;
  expect(occurrences).toBe(1);
});
