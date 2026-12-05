// Static server with SPA fallback for the e2e build: node e2e/serve.ts <dir> <port>
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";

const [root = "build-e2e", port = "5199"] = process.argv.slice(2);
const rootDir = resolve(root);
const fallback = join(rootDir, "404.html");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

const cache = new Map<string, Promise<Buffer>>();
function load(file: string): Promise<Buffer> {
  let body = cache.get(file);
  if (body === undefined) {
    body = readFile(file);
    body.catch(() => cache.delete(file));
    cache.set(file, body);
  }
  return body;
}

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  const file = normalize(join(rootDir, path));
  if (!file.startsWith(rootDir)) {
    res.writeHead(403, { "content-type": "text/plain" }).end("forbidden");
    return;
  }
  try {
    const body = await load(file);
    res.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    });
    res.end(body);
  } catch {
    res.writeHead(200, { "content-type": TYPES[".html"] });
    res.end(await load(fallback));
  }
}).listen(Number(port), "127.0.0.1");
