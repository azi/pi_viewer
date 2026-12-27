/**
 * HTTP surface. Read-only: only GET/HEAD are accepted, and every response
 * carries a restrictive CSP. The API addresses sessions by id only; no
 * client-supplied filesystem path is ever used.
 */
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import type { Config } from "./config.js";
import { isValidSessionId, type SessionStore } from "./session-store.js";

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

function hostName(header: string | undefined): string {
  if (!header) return "";
  const h = header.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1);
  return h.split(":")[0];
}

export function createApp(config: Config, store: SessionStore): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    if (!config.allowedHosts.has(hostName(c.req.header("host")))) {
      return c.text("Host not allowed", 403);
    }
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      return c.text("Read-only", 405);
    }
    await next();
    c.header("Content-Security-Policy", CSP);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cross-Origin-Opener-Policy", "same-origin");
    c.header("Cross-Origin-Resource-Policy", "same-origin");
    c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  });

  app.use("/api/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/sessions", async (c) => {
    const result = await store.scan(c.req.query("refresh") === "1");
    return c.json(result);
  });

  app.get("/api/sessions/:id", async (c) => {
    const id = c.req.param("id");
    if (!isValidSessionId(id)) return c.json({ error: "invalid session id" }, 400);
    const leaf = c.req.query("leaf") ?? null;
    if (leaf !== null && !/^[A-Za-z0-9._-]{1,128}$/.test(leaf)) return c.json({ error: "invalid leaf" }, 400);
    try {
      const view = await store.view(id, leaf);
      return view ? c.json(view) : c.json({ error: "session not found" }, 404);
    } catch (err) {
      console.error(`view ${id} failed:`, err);
      return c.json({ error: "session could not be read" }, 500);
    }
  });

  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  // Static SPA. Unknown paths fall back to index.html (client-side routes).
  let staticRoot: string | null = null;
  const serveFile = async (file: string, immutable: boolean) => {
    const body = await readFile(file);
    const type = MIME[path.extname(file)] ?? "application/octet-stream";
    return new Response(body, {
      headers: {
        "Content-Type": type,
        "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      },
    });
  };

  app.get("*", async (c) => {
    staticRoot ??= await realpath(config.staticDir).catch(() => null);
    if (!staticRoot) return c.text("Web UI not built. Run `npm run build`.", 503);
    let rel: string;
    try {
      rel = decodeURIComponent(new URL(c.req.url).pathname);
    } catch {
      return c.text("Bad path", 400);
    }
    const candidate = path.resolve(staticRoot, "." + path.posix.normalize("/" + rel));
    if (candidate.startsWith(staticRoot + path.sep)) {
      try {
        const real = await realpath(candidate);
        if (real.startsWith(staticRoot + path.sep) && (await stat(real)).isFile()) {
          return await serveFile(real, rel.startsWith("/assets/"));
        }
      } catch {
        // not found -> SPA fallback
      }
    }
    if (rel.startsWith("/assets/")) return c.text("Not found", 404);
    return serveFile(path.join(staticRoot, "index.html"), false);
  });

  return app;
}
