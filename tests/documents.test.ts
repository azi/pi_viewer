import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DocumentList, WorkspaceView } from "../src/core/types.js";
import { createApp } from "../src/server/app.js";
import { loadConfig } from "../src/server/config.js";
import { DocumentStore } from "../src/server/document-store.js";
import { SessionStore } from "../src/server/session-store.js";
import { branchedSession, jsonl, SESSION_ID } from "./fixtures.js";

const ORPHAN_ID = "0190dead-0000-7000-8000-000000000000";
const WS = `2026-10-01_redis_${SESSION_ID}`;
const ORPHAN_WS = `2026-09-01_old-topic_${ORPHAN_ID}`;
const XLSX_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x10, 0x80, 0x7f]);

let root: string;
let app: ReturnType<typeof createApp>;

const get = (url: string, init: RequestInit = {}) => app.request(`http://localhost${url}`, { ...init, headers: { host: "localhost:3456" } });
const file = (rel: string, extra = "") => get(`/files/${rel.split("/").map(encodeURIComponent).join("/")}${extra}`);

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "pv-docs-"));
  const study = path.join(root, "study");
  const sessions = path.join(root, "sessions");
  const outside = path.join(root, "outside");
  const ws = path.join(study, "sessions", WS);
  for (const d of [path.join(ws, "inbox"), path.join(ws, "output", "assets"), path.join(study, "sessions", ORPHAN_WS, "output"), path.join(study, "sessions", "not-a-workspace"), path.join(study, ".venv", "lib"), path.join(study, "proj", "deep", "deeper", "deepest"), path.join(sessions, "--proj-demo--"), outside]) {
    mkdirSync(d, { recursive: true });
  }
  writeFileSync(path.join(sessions, "--proj-demo--", `s_${SESSION_ID}.jsonl`), jsonl(branchedSession()));

  writeFileSync(path.join(ws, "inbox", "需求.xlsx"), XLSX_BYTES);
  writeFileSync(path.join(ws, "output", "report.md"), "# Report\n\n![diagram](assets/d.png)\n");
  writeFileSync(path.join(ws, "output", "assets", "d.png"), "PNG");
  writeFileSync(
    path.join(ws, "output", "page.html"),
    `<html><head><style>h1{color:red}</style></head><body><h1>Hi</h1><script>fetch("/api/sessions")</script><img src="https://evil.example/x.png"></body></html>`,
  );
  writeFileSync(path.join(ws, "output", "logo.svg"), `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);
  writeFileSync(path.join(ws, "output", ".report.md.abc.tmp"), "temp");
  writeFileSync(path.join(study, "sessions", ORPHAN_WS, "output", "old.md"), "# old");
  writeFileSync(path.join(study, "sessions", "not-a-workspace", "x.md"), "x");
  writeFileSync(path.join(study, "notes.md"), "# notes");
  writeFileSync(path.join(study, "photo.png"), "PNG");
  writeFileSync(path.join(study, "script.rb"), "puts 1");
  writeFileSync(path.join(study, ".venv", "lib", "README.md"), "noise");
  writeFileSync(path.join(study, "proj", "plan.md"), "# plan");
  writeFileSync(path.join(study, "proj", "deep", "deeper", "deepest", "too-deep.md"), "x");
  writeFileSync(path.join(outside, "secret.md"), "TOP SECRET");
  symlinkSync(path.join(outside, "secret.md"), path.join(ws, "output", "link.md"));
  symlinkSync(outside, path.join(study, "linked-dir"));

  const config = loadConfig({ SESSIONS_DIR: sessions, STUDY_DIR: study, STATIC_DIR: path.join(root, "web"), PORT: "3456" });
  app = createApp(config, new SessionStore(config.sessionsDir), new DocumentStore(config.studyDir));
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("document index", () => {
  let list: DocumentList;
  beforeAll(async () => {
    list = (await (await get("/api/documents")).json()) as DocumentList;
  });
  const paths = () => list.documents.map((d) => d.path).sort();

  it("lists workspace files of every type and legacy documents only", () => {
    expect(paths()).toEqual(
      [
        `sessions/${WS}/inbox/需求.xlsx`,
        `sessions/${WS}/output/assets/d.png`,
        `sessions/${WS}/output/logo.svg`,
        `sessions/${WS}/output/page.html`,
        `sessions/${WS}/output/report.md`,
        `sessions/${ORPHAN_WS}/output/old.md`,
        "notes.md",
        "proj/plan.md",
      ].sort(),
    );
  });

  it("skips dotfiles, noise folders, symlinks, malformed workspaces and deep legacy files", () => {
    const all = JSON.stringify(list);
    for (const hidden of [".tmp", ".venv", "link.md", "linked-dir", "not-a-workspace", "too-deep", "TOP SECRET"]) expect(all).not.toContain(hidden);
  });

  it("links documents to sessions and flags orphans and legacy files", () => {
    const byPath = new Map(list.documents.map((d) => [d.path, d]));
    expect(byPath.get(`sessions/${WS}/output/report.md`)).toMatchObject({ area: "output", kind: "markdown", sessionId: SESSION_ID, topic: "redis", session: { title: "Demo session" }, sessionMissing: false });
    expect(byPath.get(`sessions/${WS}/inbox/需求.xlsx`)).toMatchObject({ area: "inbox", kind: "spreadsheet", name: "需求.xlsx" });
    expect(byPath.get(`sessions/${ORPHAN_WS}/output/old.md`)).toMatchObject({ sessionId: ORPHAN_ID, session: null, sessionMissing: true });
    expect(byPath.get("notes.md")).toMatchObject({ area: "legacy", sessionId: null, session: null, sessionMissing: false });
  });

  it("adds document counts to the session list", async () => {
    const body = (await (await get("/api/sessions")).json()) as { documentCounts: Record<string, number> };
    expect(body.documentCounts[SESSION_ID]).toBe(5);
  });
});

describe("workspace API", () => {
  it("returns inbox and output for a session", async () => {
    const ws = (await (await get(`/api/sessions/${SESSION_ID}/workspace`)).json()) as WorkspaceView;
    expect(ws.workspace).toEqual({ name: WS, date: "2026-10-01", topic: "redis" });
    expect(ws.inbox.map((d) => d.name)).toEqual(["需求.xlsx"]);
    expect(ws.output.map((d) => d.name)).toEqual(["assets/d.png", "logo.svg", "page.html", "report.md"]);
    expect(ws.conflicts).toEqual([]);
  });

  it("returns null when the session has no workspace, and rejects bad ids", async () => {
    const ws = (await (await get("/api/sessions/0190ffff-1111-7000-8000-000000000000/workspace")).json()) as WorkspaceView;
    expect(ws).toEqual({ workspace: null, conflicts: [], inbox: [], output: [], progress: [] });
    expect((await get("/api/sessions/..%2Fx/workspace")).status).toBe(400);
  });
});

describe("serving files", () => {
  it("serves Markdown as plain text, never HTML", async () => {
    const res = await file(`sessions/${WS}/output/report.md`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toContain("# Report");
  });

  it("sandboxes HTML: no scripts, opaque origin, nothing external", async () => {
    const res = await file(`sessions/${WS}/output/page.html`);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const csp = res.headers.get("content-security-policy")!;
    const directives = csp.split(";").map((d) => d.trim());
    expect(directives).toContain("sandbox"); // no allow-scripts, no allow-same-origin
    expect(directives).toContain("default-src 'none'");
    expect(csp).not.toMatch(/script-src|allow-scripts|allow-same-origin|https?:|\*/);
    expect(directives).toContain("img-src data:");
    expect(directives).toContain("frame-ancestors 'self'");
  });

  it("sandboxes SVG too", async () => {
    const res = await file(`sessions/${WS}/output/logo.svg`);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
  });

  it("downloads Excel as an attachment with identical bytes and a UTF-8 file name", async () => {
    const res = await file(`sessions/${WS}/inbox/需求.xlsx`);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="__.xlsx"; filename*=UTF-8''${encodeURIComponent("需求.xlsx")}`);
    expect(Buffer.from(await res.arrayBuffer()).equals(XLSX_BYTES)).toBe(true);
    expect(res.headers.get("content-length")).toBe(String(XLSX_BYTES.length));
  });

  it("forces a download with ?download=1", async () => {
    const res = await file(`sessions/${WS}/output/page.html`, "?download=1");
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
  });

  it("serves relative Markdown images and orphan documents", async () => {
    expect((await file(`sessions/${WS}/output/assets/d.png`)).headers.get("content-type")).toBe("image/png");
    expect((await file(`sessions/${ORPHAN_WS}/output/old.md`)).status).toBe(200);
  });

  it("rejects traversal, symlinks, unindexed and hidden files", async () => {
    const attempts = [
      "/files/../outside/secret.md",
      "/files/%2e%2e/outside/secret.md",
      "/files/sessions/..%2F..%2Foutside%2Fsecret.md",
      `/files/sessions/${WS}/output/link.md`,
      "/files/linked-dir/secret.md",
      `/files/sessions/${WS}/output/.report.md.abc.tmp`,
      "/files/.venv/lib/README.md",
      "/files/script.rb.missing",
      "/files//etc/passwd",
      "/files/",
    ];
    for (const url of attempts) {
      const res = await get(url);
      // "/files/../x" is normalized to "/x" before routing and reaches the SPA
      // fallback (503 here: no web build in tests). Never served as a file.
      expect([400, 404, 503]).toContain(res.status);
      expect(res.headers.get("content-disposition")).toBeNull();
      expect(await res.text()).not.toContain("TOP SECRET");
    }
  });

  it("keeps the app CSP on normal API responses", async () => {
    expect((await get("/api/documents")).headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("re-reads the index for files created after the last scan", async () => {
    writeFileSync(path.join(root, "study", "sessions", WS, "output", "new.md"), "# new");
    const res = await file(`sessions/${WS}/output/new.md`);
    expect(res.status).toBe(200);
    expect(readFileSync(path.join(root, "study", "sessions", WS, "output", "new.md"), "utf8")).toBe("# new");
  });
});
