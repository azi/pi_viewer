/**
 * HTTP surface. Read-only: only GET/HEAD are accepted, and every response
 * carries a restrictive CSP. Sessions are addressed by id; documents only by
 * a path that must already be in the document index.
 */
import { createReadStream } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { Hono } from "hono";
import type { DocumentList, DocumentListItem } from "../core/types.js";
import type { Config } from "./config.js";
import { LEGACY_LISTED, type DocumentStore } from "./document-store.js";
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

/**
 * Served study HTML (and SVG): sandboxed with no scripts and an opaque origin,
 * so it can neither run code nor read the Viewer's API even if opened directly.
 * Inline styles and data: images are allowed; nothing else loads. Relative
 * images cannot work here anyway: the opaque origin is refused by our
 * Cross-Origin-Resource-Policy: same-origin, which we keep so other websites
 * cannot probe local files through <img>.
 */
const DOC_CSP = [
  "sandbox",
  "default-src 'none'",
  "style-src 'unsafe-inline' 'self'",
  "img-src data:",
  "font-src data:",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ");

const INLINE_TYPES: Record<string, string> = {
  ".md": "text/plain; charset=utf-8",
  ".markdown": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".json": "text/plain; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

function contentDisposition(type: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function hostName(header: string | undefined): string {
  if (!header) return "";
  const h = header.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1);
  return h.split(":")[0];
}

export function createApp(config: Config, store: SessionStore, docs: DocumentStore): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    if (!config.allowedHosts.has(hostName(c.req.header("host")))) {
      return c.text("Host not allowed", 403);
    }
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      return c.text("Read-only", 405);
    }
    await next();
    // Routes serving study files set their own (stricter) policy.
    if (!c.res.headers.has("Content-Security-Policy")) c.header("Content-Security-Policy", CSP);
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
    const refresh = c.req.query("refresh") === "1";
    const [result, list] = await Promise.all([store.scan(refresh), docs.scan(refresh)]);
    const documentCounts: Record<string, number> = {};
    for (const d of list.byPath.values()) if (d.sessionId && d.area !== "progress") documentCounts[d.sessionId] = (documentCounts[d.sessionId] ?? 0) + 1;
    const sessions = result.sessions.map(s => {
      const found = list.progress.get(s.id);
      if (!found) return s;
      const { state, milestone, updated } = found.snapshot;
      return { ...s, progress: { state, milestone, updated } };
    });
    return c.json({ ...result, sessions, documentCounts });
  });

  app.get("/api/documents", async (c) => {
    const [sessions, list] = await Promise.all([store.scan(), docs.list()]);
    const byId = new Map(sessions.sessions.map((s) => [s.id, s]));
    const documents: DocumentListItem[] = list.documents
      .filter((d) => d.area !== "legacy" || LEGACY_LISTED.has(d.kind))
      .map((d) => {
        const s = d.sessionId ? byId.get(d.sessionId) : undefined;
        return { ...d, session: s ? { title: s.title, cwd: s.cwd } : null, sessionMissing: !!d.sessionId && !s };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    return c.json({ documents, error: list.error } satisfies DocumentList);
  });

  app.get("/api/sessions/:id/workspace", async (c) => {
    const id = c.req.param("id");
    if (!isValidSessionId(id)) return c.json({ error: "invalid session id" }, 400);
    return c.json(await docs.workspace(id));
  });

  app.get("/api/sessions/:id", async (c) => {
    const id = c.req.param("id");
    if (!isValidSessionId(id)) return c.json({ error: "invalid session id" }, 400);
    const leaf = c.req.query("leaf") ?? null;
    if (leaf !== null && !/^[A-Za-z0-9._-]{1,128}$/.test(leaf)) return c.json({ error: "invalid leaf" }, 400);
    const item = c.req.query("item") ?? null;
    if (item !== null && !/^[A-Za-z0-9._-]{1,128}$/.test(item)) return c.json({ error: "invalid item" }, 400);
    try {
      const view = await store.view(id, leaf, item, await docs.progress(id));
      return view ? c.json(view) : c.json({ error: "session not found" }, 404);
    } catch (err) {
      console.error(`view ${id} failed:`, err);
      return c.json({ error: "session could not be read" }, 500);
    }
  });

  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  // Study files: /files/<path relative to the study root>. Only indexed files.
  app.get("/files/*", async (c) => {
    let rel: string;
    try {
      rel = decodeURIComponent(new URL(c.req.url).pathname.slice("/files/".length));
    } catch {
      return c.text("Bad path", 400);
    }
    if (!rel || rel.includes("\0") || rel.split("/").some((seg) => seg === ".." || seg === "." || seg === "")) return c.text("Not found", 404);
    const found = await docs.resolve(rel);
    if (!found) return c.text("Not found", 404);
    const { abs } = found;
    const fileName = path.basename(abs);
    const inlineType = INLINE_TYPES[path.extname(abs).toLowerCase()];
    const download = c.req.query("download") === "1" || !inlineType;
    const headers: Record<string, string> = {
      "Cache-Control": "no-cache",
      "Content-Security-Policy": DOC_CSP,
      "X-Content-Type-Options": "nosniff",
      "Content-Type": download ? "application/octet-stream" : inlineType,
      "Content-Disposition": contentDisposition(download ? "attachment" : "inline", fileName),
    };
    headers["Content-Length"] = String((await stat(abs)).size);
    if (c.req.method === "HEAD") return new Response(null, { headers });
    const body = Readable.toWeb(createReadStream(abs)) as ReadableStream;
    return new Response(body, { headers });
  });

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
