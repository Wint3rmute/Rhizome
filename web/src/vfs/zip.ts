// A minimal zip writer and reader. The writer stores entries uncompressed
// ("stored"), which every unzip tool reads; project files are a few kilobytes
// of text, so compression would buy nothing worth a dependency. The reader
// accepts both stored and deflated entries, because archives made by ordinary
// zip tools are usually deflated. Format reference: PKWARE APPNOTE.TXT,
// sections 4.3.7 (local header), 4.3.12 (central directory) and 4.3.16 (end
// of central directory).

/** A file (with `content`) or a directory (a path ending in `/`). */
export interface ZipEntry {
  path: string;
  content?: string | Uint8Array;
}

/** Limits applied while reading an archive, to keep a hostile zip bounded. */
export interface ReadZipOptions {
  maxEntries?: number;
  maxTotalBytes?: number;
}

const DEFAULT_MAX_ENTRIES = 10_000;
const DEFAULT_MAX_TOTAL_BYTES = 100 * 1024 * 1024;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE), as zip stores it for every entry. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    // The index is masked to 0..255, so the table always has the entry.
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// General purpose flag bit 11: names are UTF-8.
const UTF8_FLAG = 0x0800;
// MS-DOS date 1980-01-01, 00:00. A fixed stamp keeps the archive
// byte-for-byte reproducible; extractors just show that date.
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const DOS_TIME = 0;

/** Builds a zip archive holding `entries`, in order. */
export function createZip(entries: ZipEntry[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    const data =
      typeof entry.content === "string"
        ? encoder.encode(entry.content)
        : (entry.content ?? new Uint8Array());
    const crc = crc32(data);
    const isDir = entry.path.endsWith("/");

    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed: 2.0
    lv.setUint16(6, UTF8_FLAG, true);
    lv.setUint16(8, 0, true); // method: stored
    lv.setUint16(10, DOS_TIME, true);
    lv.setUint16(12, DOS_DATE, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, (3 << 8) | 20, true); // made by: Unix, 2.0
    cv.setUint16(6, 20, true);
    cv.setUint16(8, UTF8_FLAG, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, DOS_TIME, true);
    cv.setUint16(14, DOS_DATE, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    // Unix mode in the high half: rwxr-xr-x dirs, rw-r--r-- files, so
    // extracted files are not left read-only or executable.
    const mode = isDir ? 0o40755 : 0o100644;
    cv.setUint32(38, ((mode << 16) | (isDir ? 0x10 : 0)) >>> 0, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);

    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }

  const centralSize = centrals.reduce((sum, c) => sum + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + end.length);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Reads a zip archive into its entries, decompressing deflated files. */
export async function readZip(
  bytes: Uint8Array,
  options: ReadZipOptions = {},
): Promise<ZipEntry[]> {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndOfCentralDirectory(view);
  const disk = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  if (disk !== 0 || centralDisk !== 0) {
    throw new Error("multi-disk zip archives are not supported");
  }
  const count = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (
    count === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    throw new Error("ZIP64 archives are not supported");
  }
  if (count > maxEntries) {
    throw new Error(
      `zip archive has too many entries (${String(count)} > ${String(maxEntries)})`,
    );
  }
  if (centralOffset + centralSize > bytes.byteLength) {
    throw new Error("zip central directory is out of bounds");
  }

  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let offset = centralOffset;
  let totalBytes = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > bytes.byteLength) {
      throw new Error("truncated zip central directory");
    }
    if (view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("invalid zip central directory entry");
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const crc = view.getUint32(offset + 16, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const externalAttributes = view.getUint32(offset + 38, true);
    const localOffset = view.getUint32(offset + 42, true);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > bytes.byteLength) {
      throw new Error("truncated zip entry name");
    }
    const name = decoder.decode(bytes.subarray(nameStart, nameEnd));
    offset = nameEnd + extraLength + commentLength;
    if (offset > bytes.byteLength) {
      throw new Error("truncated zip central directory");
    }
    if ((flags & 0x1) !== 0) {
      throw new Error(`zip entry "${name}" is encrypted`);
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      throw new Error("ZIP64 archives are not supported");
    }
    const unixMode = (externalAttributes >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`zip entry "${name}" is a symlink`);
    }
    const isDir =
      name.endsWith("/") ||
      (externalAttributes & 0x10) !== 0 ||
      unixMode === 0o040000;
    if (isDir) {
      entries.push({ path: name.endsWith("/") ? name : `${name}/` });
      continue;
    }
    totalBytes += uncompressedSize;
    if (totalBytes > maxTotalBytes) {
      throw new Error("zip archive is too large");
    }
    if (localOffset + 30 > bytes.byteLength) {
      throw new Error(`zip entry "${name}" has an invalid local header`);
    }
    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`zip entry "${name}" has an invalid local header`);
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new Error(`zip entry "${name}" is truncated`);
    }
    const compressed = bytes.subarray(dataStart, dataEnd);
    let content: Uint8Array;
    if (method === 0) {
      content = compressed;
    } else if (method === 8) {
      content = await inflateRaw(compressed, uncompressedSize, name);
    } else {
      throw new Error(
        `zip entry "${name}" uses unsupported compression method ${String(method)}`,
      );
    }
    if (content.length !== uncompressedSize) {
      throw new Error(`zip entry "${name}" has an unexpected size`);
    }
    if (crc32(content) !== crc) {
      throw new Error(`zip entry "${name}" failed its CRC check`);
    }
    entries.push({ path: name, content });
  }
  return entries;
}

function findEndOfCentralDirectory(view: DataView): number {
  const min = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let i = view.byteLength - 22; i >= min; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLength = view.getUint16(i + 20, true);
      if (i + 22 + commentLength === view.byteLength) return i;
    }
  }
  throw new Error("not a zip archive (no end-of-central-directory record)");
}

async function inflateRaw(
  data: Uint8Array,
  size: number,
  name: string,
): Promise<Uint8Array> {
  // The declared size fits the remaining archive budget. Enforce it as
  // chunks arrive, since the compressed stream can expand far beyond it.
  const content = new Uint8Array(size);
  const reader = new Blob([data.slice()])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return content.subarray(0, offset);
    if (value.length > size - offset) {
      await reader.cancel();
      throw new Error(`zip entry "${name}" exceeds its declared size`);
    }
    content.set(value, offset);
    offset += value.length;
  }
}
