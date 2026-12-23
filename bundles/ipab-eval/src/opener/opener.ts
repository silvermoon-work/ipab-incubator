import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { normalizeSafeRelPath } from "../archive.js";
import { loadBundle } from "../bundle.js";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function mimeTypeForPath(relPath: string): string {
  const dot = relPath.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  const ext = relPath.slice(dot).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

export interface CompareOpenerServer {
  readonly url: string;
  readonly port: number;
  readonly cid: string;
  close(): Promise<void>;
}

export async function startCompareOpener(
  bundleDir: string,
  port = 0,
): Promise<CompareOpenerServer> {
  const loaded = await loadBundle(bundleDir, "compare");

  const server: Server = createServer((req, res) => {
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }

    const rawUrl = req.url ?? "/";
    const pathname = rawUrl.split("?")[0] ?? "/";
    let relPath: string;
    try {
      const decoded = decodeURIComponent(pathname).replace(/^\/+/, "");
      relPath = decoded === "" ? "index.html" : normalizeSafeRelPath(decoded);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }

    const bytes = loaded.files.get(relPath);
    if (!bytes) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    res.writeHead(200, {
      "Content-Type": mimeTypeForPath(relPath),
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:;",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    res.end(Buffer.from(bytes));
  });

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", rejectReady);
      resolveReady();
    });
  });

  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(addr.port)}`,
    port: addr.port,
    cid: loaded.cid,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err) rejectClose(err);
          else resolveClose();
        });
      }),
  };
}
