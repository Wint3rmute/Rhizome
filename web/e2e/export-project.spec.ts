import { expect, test } from "./fixtures";
import { createFromExample } from "./helpers";

// "Export project as zip" at the bottom of the Overview page downloads every project file as a zip whose
// single top-level folder is the project's slug, so it unpacks straight into
// the repository's `examples/<name>/`.

// Entry names from the zip's central directory.
function zipEntryNames(bytes: Buffer): string[] {
  const eocd = bytes.length - 22;
  expect(bytes.readUInt32LE(eocd)).toBe(0x06054b50);
  const count = bytes.readUInt16LE(eocd + 10);
  let offset = bytes.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const nameLength = bytes.readUInt16LE(offset + 28);
    names.push(bytes.toString("utf8", offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength;
  }
  return names;
}

test("Export on the Overview page downloads the project as a zip", async ({
  page,
}) => {
  const id = await createFromExample(page, /homelab/i, "e2e-export");
  // A visitor's projects live in their guest account's namespace.
  expect(id).toMatch(/^guest-[0-9a-f]{8}\/e2e-export$/);
  await page.goto(`/projects/${id}/overview`);

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export project as zip" }).click();
  const download = await downloading;

  // Named by the slug alone: the namespace is not part of the folder.
  expect(download.suggestedFilename()).toBe("e2e-export.zip");
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const names = zipEntryNames(Buffer.concat(chunks));

  expect(names).toContain("e2e-export/main.hcl");
  expect(names).toContain("e2e-export/views/homelab.hcl");
  expect(names.every((name) => name.startsWith("e2e-export/"))).toBe(true);
});
