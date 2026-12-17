import { describe, expect, it } from "vitest";
import { crc32, createZip, readZip } from "./zip";

// Reads a store-only zip back through its central directory — the part
// unzip tools trust — so the test checks what an extractor would see.
function readStoredEntries(
  bytes: Uint8Array,
): { path: string; content: string }[] {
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
    expect(readStoredEntries(zip)).toEqual([
      { path: "homelab/main.hcl", content: 'system "Homelab" {}\n' },
      { path: "homelab/views/ovh.hcl", content: "# zażółć\n" },
    ]);
  });

  it("stores a directory entry as a trailing-slash path with no data", () => {
    expect(readStoredEntries(createZip([{ path: "homelab/docs/" }]))).toEqual([
      { path: "homelab/docs/", content: "" },
    ]);
  });

  it("is a valid empty archive with no entries", () => {
    expect(readStoredEntries(createZip([]))).toEqual([]);
  });
});

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data.slice()])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function createDeflatedZip(
  path: string,
  content: string,
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const name = encoder.encode(path);
  const data = encoder.encode(content);
  const compressed = await deflateRaw(data);
  const crc = crc32(data);
  const local = new Uint8Array(30 + name.length + compressed.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(6, 0x0800, true);
  lv.setUint16(8, 8, true);
  lv.setUint32(14, crc, true);
  lv.setUint32(18, compressed.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, name.length, true);
  local.set(name, 30);
  local.set(compressed, 30 + name.length);
  const central = new Uint8Array(46 + name.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, (3 << 8) | 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint16(8, 0x0800, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(16, crc, true);
  cv.setUint32(20, compressed.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, name.length, true);
  cv.setUint32(42, 0, true);
  central.set(name, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length, true);
  const out = new Uint8Array(local.length + central.length + end.length);
  out.set(local, 0);
  out.set(central, local.length);
  out.set(end, local.length + central.length);
  return out;
}

describe("readZip", () => {
  it("reads stored entries written by createZip", async () => {
    const zip = createZip([
      { path: "homelab/main.hcl", content: 'system "Homelab" {}\n' },
      { path: "homelab/docs/" },
    ]);
    const entries = await readZip(zip);
    expect(entries.map((entry) => entry.path)).toEqual([
      "homelab/main.hcl",
      "homelab/docs/",
    ]);
    const content = entries[0]?.content;
    expect(content).toBeInstanceOf(Uint8Array);
    if (content instanceof Uint8Array) {
      expect(new TextDecoder().decode(content)).toBe('system "Homelab" {}\n');
    }
    expect(entries[1]?.content).toBeUndefined();
  });

  it("stops inflation when output exceeds the declared size", async () => {
    const zip = await createDeflatedZip("main.hcl", "x".repeat(128 * 1024));
    const view = new DataView(zip.buffer);
    const central = view.getUint32(zip.length - 6, true);
    view.setUint32(central + 24, 1, true);
    await expect(readZip(zip, { maxTotalBytes: 1 })).rejects.toThrow(
      /exceeds its declared size/,
    );
  });

  it("reads deflated entries", async () => {
    const zip = await createDeflatedZip("p/main.hcl", 'system "P" {}\n');
    const entries = await readZip(zip);
    expect(entries).toHaveLength(1);
    const content = entries[0]?.content;
    expect(content).toBeInstanceOf(Uint8Array);
    if (content instanceof Uint8Array) {
      expect(new TextDecoder().decode(content)).toBe('system "P" {}\n');
    }
  });

  it("rejects bytes that are not a zip archive", async () => {
    await expect(readZip(new Uint8Array([1, 2, 3]))).rejects.toThrow(
      /not a zip archive/,
    );
  });
});
