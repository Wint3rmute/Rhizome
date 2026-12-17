import { describe, expect, it } from "vitest";
import { readProjectArchive } from "./import";
import { createZip } from "./zip";

const encoder = new TextEncoder();

describe("readProjectArchive", () => {
  it("strips a single top-level folder and keeps files and empty dirs", async () => {
    const zip = createZip([
      { path: "sae/main.hcl", content: 'system "SAE" {}\n' },
      { path: "sae/docs/" },
      { path: "sae/docs/notes.md", content: "# Notes\n" },
    ]);
    const archive = await readProjectArchive(zip, "fallback");
    expect(archive.name).toBe("sae");
    expect(archive.files).toEqual([
      { path: "docs" },
      { path: "docs/notes.md", content: "# Notes\n" },
      { path: "main.hcl", content: 'system "SAE" {}\n' },
    ]);
  });

  it("accepts main.hcl at the root and uses the fallback name", async () => {
    const zip = createZip([
      { path: "main.hcl", content: 'system "Root" {}\n' },
      { path: "views/main.hcl", content: 'view "main" {}\n' },
    ]);
    const archive = await readProjectArchive(zip, "my-project");
    expect(archive.name).toBe("my-project");
    expect(archive.files).toEqual([
      { path: "main.hcl", content: 'system "Root" {}\n' },
      { path: "views/main.hcl", content: 'view "main" {}\n' },
    ]);
  });

  it("rejects an archive without main.hcl", async () => {
    const zip = createZip([{ path: "docs/notes.md", content: "# Notes\n" }]);
    await expect(readProjectArchive(zip, "x")).rejects.toThrow(/main\.hcl/);
  });

  it("rejects a path that escapes the project", async () => {
    const zip = createZip([
      { path: "main.hcl", content: "" },
      { path: "../evil.md", content: "nope" },
    ]);
    await expect(readProjectArchive(zip, "x")).rejects.toThrow(/escapes/);
  });

  it("rejects an absolute path", async () => {
    const zip = createZip([
      { path: "main.hcl", content: "" },
      { path: "/etc/passwd", content: "nope" },
    ]);
    await expect(readProjectArchive(zip, "x")).rejects.toThrow(/absolute/);
  });

  it("rejects files mixed inside and outside the top-level folder", async () => {
    const zip = createZip([
      { path: "sae/main.hcl", content: "" },
      { path: "other.md", content: "nope" },
    ]);
    await expect(readProjectArchive(zip, "x")).rejects.toThrow(/mixes/);
  });

  it("rejects non-UTF-8 file content", async () => {
    const zip = createZip([
      { path: "main.hcl", content: "" },
      { path: "blob.bin", content: new Uint8Array([0xff, 0xfe]) },
    ]);
    await expect(readProjectArchive(zip, "x")).rejects.toThrow(/UTF-8/);
  });

  it("rejects files used as ancestor directories in either order", async () => {
    const entries = [
      { path: "p/main.hcl", content: "" },
      { path: "p/docs", content: "" },
      { path: "p/docs/sub/notes.md", content: "" },
    ];
    for (const files of [entries, [...entries].reverse()]) {
      await expect(readProjectArchive(createZip(files), "x")).rejects.toThrow(
        /p\/docs.*file/,
      );
    }
  });

  it("rejects duplicate entries", async () => {
    const zip = createZip([
      { path: "main.hcl", content: "" },
      { path: "main.hcl", content: "again" },
    ]);
    await expect(readProjectArchive(zip, "x")).rejects.toThrow(/duplicate/);
  });

  it("rejects a directory named main.hcl", async () => {
    const zip = createZip([{ path: "main.hcl/" }]);
    await expect(readProjectArchive(zip, "x")).rejects.toThrow(
      /main\.hcl must be a file/,
    );
  });

  it("decodes UTF-8 content", async () => {
    const zip = createZip([
      { path: "main.hcl", content: encoder.encode("# zażółć\n") },
    ]);
    const archive = await readProjectArchive(zip, "x");
    expect(archive.files).toEqual([
      { path: "main.hcl", content: "# zażółć\n" },
    ]);
  });
});
