import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.js";
import { loadConfig } from "../src/server/config.js";
import { DocumentStore } from "../src/server/document-store.js";
import { SessionStore } from "../src/server/session-store.js";
import { branchedSession, header, jsonl, SESSION_ID, user } from "./fixtures.js";

let root: string;
let app: ReturnType<typeof createApp>;
const OUTSIDE_ID = "0190ffff-0000-7000-8000-000000000000";

const get = (url: string, init: RequestInit = {}) =>
  app.request(`http://localhost${url}`, { ...init, headers: { host: "localhost:3456", ...(init.headers as Record<string, string>) } });

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "pi-viewer-test-"));
  const sessions = path.join(root, "sessions");
  const outside = path.join(root, "outside");
  const web = path.join(root, "web");
  mkdirSync(path.join(sessions, "--proj-demo--"), { recursive: true });
  mkdirSync(outside);
  mkdirSync(path.join(web, "assets"), { recursive: true });

  writeFileSync(path.join(sessions, "--proj-demo--", `2026-10-01_${SESSION_ID}.jsonl`), jsonl(branchedSession()));
  writeFileSync(path.join(sessions, "--proj-demo--", "broken.jsonl"), "not a session\n");
  // A session outside the root reachable only through symlinks must be ignored.
  writeFileSync(path.join(outside, "x.jsonl"), jsonl([header({ id: OUTSIDE_ID }), user("u1", null, "outside secret")]));
  symlinkSync(outside, path.join(sessions, "--linked-dir--"));
  symlinkSync(path.join(outside, "x.jsonl"), path.join(sessions, "--proj-demo--", "linked.jsonl"));

  writeFileSync(path.join(web, "index.html"), "<!doctype html><title>Pi Viewer</title>");
  writeFileSync(path.join(web, "assets", "app.js"), "console.log(1)");
  writeFileSync(path.join(root, "secret.txt"), "TOP SECRET");

  const config = loadConfig({ SESSIONS_DIR: sessions, STATIC_DIR: web, PORT: "3456" });
  app = createApp(config, new SessionStore(config.sessionsDir), new DocumentStore(path.join(root, "no-study")));
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("session API", () => {
  it("lists valid sessions, skips broken files and symlinked content", async () => {
    const res = await get("/api/sessions");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessions: { id: string; title: string }[]; invalidFiles: number };
    expect(body.sessions.map((s) => s.id)).toEqual([SESSION_ID]);
    expect(body.sessions[0].title).toBe("Demo session");
    expect(body.invalidFiles).toBe(1);
    expect(JSON.stringify(body)).not.toContain(OUTSIDE_ID);
  });

  it("returns a session view by id", async () => {
    const res = await get(`/api/sessions/${SESSION_ID}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; branches: unknown[] };
    expect(body.branches).toHaveLength(2);
    const linked = await get(`/api/sessions/${SESSION_ID}?item=u2`);
    expect(await linked.json()).toMatchObject({ leafId: "a2", target: { itemId: "u2", switchedBranch: true } });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects malformed ids and unknown sessions", async () => {
    expect((await get("/api/sessions/..%2F..%2Fsecret")).status).toBe(400);
    expect((await get(`/api/sessions/${OUTSIDE_ID}`)).status).toBe(404);
    expect((await get(`/api/sessions/${SESSION_ID}?leaf=../x`)).status).toBe(400);
    expect((await get(`/api/sessions/${SESSION_ID}?item=../x`)).status).toBe(400);
  });
});

describe("HTTP hardening", () => {
  it("rejects foreign Host headers (DNS rebinding)", async () => {
    const res = await app.request("http://evil.example/api/sessions", { headers: { host: "evil.example" } });
    expect(res.status).toBe(403);
  });

  it("is read-only", async () => {
    expect((await get("/api/sessions", { method: "POST" })).status).toBe(405);
    expect((await get(`/api/sessions/${SESSION_ID}`, { method: "DELETE" })).status).toBe(405);
  });

  it("sets a restrictive CSP on pages and API responses", async () => {
    for (const url of ["/", "/api/health"]) {
      const csp = (await get(url)).headers.get("content-security-policy") ?? "";
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
    }
  });

  it("serves the SPA for client routes and assets, but never files outside the web root", async () => {
    const spa = await get(`/sessions/${SESSION_ID}`);
    expect(spa.status).toBe(200);
    expect(await spa.text()).toContain("Pi Viewer");
    expect((await get("/assets/app.js")).headers.get("content-type")).toContain("javascript");
    expect((await get("/assets/missing.js")).status).toBe(404);
    for (const url of ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt"]) {
      const body = await (await get(url)).text();
      expect(body).not.toContain("TOP SECRET");
    }
  });
});
