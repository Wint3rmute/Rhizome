import { describe, expect, it } from "vitest";
import { crc32, createZip } from "./zip";

// Reads a store-only zip back through its central directory — the part
// unzip tools trust — so the test checks what an extractor would see.
function readZip(bytes: Uint8Array): { path: string; content: string }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  expect(view.getUint32(eocd, true)).toBe(0x06054b50);
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries = [];
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(offset, true)).toBe(0x02014b50);
    const crc = view.getUint32(offset + 16, true);
    const size = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const localOffset = view.getUint32(offset + 42, true);
    const path = decoder.decode(
      bytes.subarray(offset + 46, offset + 46 + nameLength),
    );
    expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const dataStart = localOffset + 30 + localNameLength;
    const data = bytes.subarray(dataStart, dataStart + size);
    expect(crc32(data)).toBe(crc);
    entries.push({ path, content: decoder.decode(data) });
    offset += 46 + nameLength;
  }
  return entries;
}

describe("crc32", () => {
  it("matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("is zero for no bytes", () => {
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe("createZip", () => {
  it("round-trips files, keeping their paths and UTF-8 content", () => {
    const zip = createZip([
      { path: "homelab/main.hcl", content: 'system "Homelab" {}\n' },
      { path: "homelab/views/ovh.hcl", content: "# zażółć\n" },
    ]);
    expect(readZip(zip)).toEqual([
      { path: "homelab/main.hcl", content: 'system "Homelab" {}\n' },
      { path: "homelab/views/ovh.hcl", content: "# zażółć\n" },
    ]);
  });

  it("stores a directory entry as a trailing-slash path with no data", () => {
    expect(readZip(createZip([{ path: "homelab/docs/" }]))).toEqual([
      { path: "homelab/docs/", content: "" },
    ]);
  });

  it("is a valid empty archive with no entries", () => {
    expect(readZip(createZip([]))).toEqual([]);
  });
});
