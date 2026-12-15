import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";

export interface StaticServerOptions {
  /** Directory with the files to serve. Requests never read outside it. */
  root: string;
  /** TCP port to listen on. Port 0 picks a free port for tests. */
  port: number;
  /** Bind address. Defaults to 127.0.0.1; pass a LAN address to accept tunnel traffic. */
  host?: string;
  /** Optional routes that run before the static files. Return true to claim the request. */
  routes?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
}

/** A running static file server. The caller closes it. */
export interface StaticServer {
  ready: Promise<void>;
  /** Base URL, for example http://127.0.0.1:8787/ */
  url: string;
  close(): void;
}

/** One type per extension; the map stays closed to unknown types. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

/** The server refuses every path that leaves the content root. */
function safeResolve(root: string, urlPath: string): string | null {
  const relative = decodeURIComponent(new URL(urlPath, "http://x").pathname).replace(/^\/+/, "");
  const target = resolve(join(root, normalize(relative)));
  if (!target.startsWith(root + sep)) return null;
  return target;
}

function respond(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "content-type": CONTENT_TYPES[".txt"] });
  res.end(message);
}

function handle(root: string, req: IncomingMessage, res: ServerResponse): void {
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    respond(res, 405, "method not allowed");
    return;
  }
  const pathname = new URL(req.url ?? "/", "http://x").pathname;
  // A directory request serves the index.html inside it.
  const resolved = safeResolve(root, pathname.endsWith("/") ? pathname + "index.html" : pathname);
  if (resolved === null || !existsSync(resolved) || !statSync(resolved).isFile()) {
    respond(res, 404, "not found");
    return;
  }
  sendFile(res, method, resolved);
}

function sendFile(res: ServerResponse, method: string, file: string): void {
  const type = CONTENT_TYPES[extname(file)] ?? "application/octet-stream";
  // no-cache makes browsers and edge caches revalidate, so edits reach the phone.
  res.writeHead(200, { "content-type": type, "cache-control": "no-cache" });
  if (method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}

/** Starts a static file server that never reads outside its root. */
export function startStaticServer(options: StaticServerOptions): StaticServer {
  const root = resolve(options.root);
  const host = options.host ?? "127.0.0.1";
  const server = createServer((req, res) => {
    void (async () => {
      // The router may claim the request, any method, before the static files answer.
      if ((await options.routes?.(req, res)) === true) return;
      handle(root, req, res);
    })();
  });
  let baseUrl = "";
  const ready = new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(options.port, host, () => {
      const address = server.address();
      if (address !== null && typeof address === "object") {
        // A wildcard listen reports ::; the caller's host is the useful name.
        baseUrl = address.address.includes(":") && address.address !== "::1"
          ? `http://${host}:${address.port}/`
          : `http://127.0.0.1:${address.port}/`;
      } else {
        baseUrl = `http://127.0.0.1:${options.port}/`;
      }
      ok();
    });
  });
  return {
    ready,
    get url() {
      if (baseUrl === "") throw new Error("server is not ready");
      return baseUrl;
    },
    close() {
      server.close();
    },
  };
}
