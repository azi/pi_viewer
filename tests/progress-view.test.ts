import { mkdtemp, rm, symlink, unlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commitProgress, prepareProgress } from "../extension/progress.js";
import { ensureWorkspace } from "../extension/workspace.js";
import { createApp } from "../src/server/app.js";
import { loadConfig } from "../src/server/config.js";
import { SessionStore } from "../src/server/session-store.js";
import { DocumentStore } from "../src/server/document-store.js";
import { isShortSession } from "../src/web/session-groups.js";
import { branchedSession, jsonl, SESSION_ID } from "./fixtures.js";

let root: string;
let app: ReturnType<typeof createApp>;
let dir: string;
const get = async (url: string) => {
  const response = await app.request(`http://localhost/api/${url}`, { headers: { host: "localhost:3456" } });
  expect(response.status).toBe(200);
  return response.json();
};
const session = `sessions/${SESSION_ID}`;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "viewer-tracking-"));
  const sessions = path.join(root, "pi");
  const study = path.join(root, "study");
  await mkdir(path.join(sessions, "demo"), { recursive: true });
  await writeFile(path.join(sessions, "demo", `2026-10-01_${SESSION_ID}.jsonl`), jsonl(branchedSession()));
  const { workspace } = await ensureWorkspace(study, { id: SESSION_ID }, "test");
  dir = path.join(workspace.dir, "progress");
  const progress = prepareProgress(null, {
    status: "規劃中", revision: "init", milestone: "登入", goal: "登入", roadmap: "- [ ] 驗證", current: "設計中",
    next: "測試", proven: "尚未測試", questions: "無", blockers: "無", event: { title: "登入方式", body: "決策理由" },
  }, { sessionId: SESSION_ID, entryId: "u1", branch: "a1" });
  await commitProgress(workspace, null, progress);
  app = createApp(loadConfig({ PORT: "3456" }), new SessionStore(sessions), new DocumentStore(study));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("S2 files in the S3 Viewer", () => {
  it("shows a compact sidebar label, with no output files or short-session filtering", async () => {
    const list = await get("sessions");
    const s = list.sessions[0];
    expect(s.progress).toEqual({ state: "規劃中", milestone: "登入", updated: expect.any(String) });
    expect(isShortSession({ ...s, name: null }, 0)).toBe(false);
    expect(list.documentCounts).toEqual({});
    expect((await get("documents")).documents).toEqual([]);
  });

  it("lists only the two public progress files for preview and download", async () => {
    await writeFile(path.join(dir, ".pending.json"), "private");
    await writeFile(path.join(dir, "notes.md"), "private");
    const ws = await get(`${session}/workspace`);
    expect(ws.progress.map((d: { name: string }) => d.name)).toEqual(["status.md", "devlog.md"]);
    expect(ws.inbox).toEqual([]);
    expect(ws.output).toEqual([]);
    const base = `http://localhost/files/sessions/${ws.workspace.name}/progress/`;
    const open = (name: string) => app.request(base + name, { headers: { host: "localhost:3456" } });
    expect(await (await open("status.md")).text()).toContain("上次停在這裡");
    expect(await (await open("devlog.md?download=1")).text()).toContain("決策理由");
    expect((await open(".pending.json")).status).toBe(404);
    expect((await open("notes.md")).status).toBe(404);
  });

  it("counts user questions after the checkpoint on the displayed branch only", async () => {
    const { progress } = await get(session);
    expect(progress.freshness).toBe(1);
    expect(progress.body).toContain(`/${SESSION_ID}?item=u1`);
    expect(progress.log).toContain("決策理由");
    expect((await get(`${session}?leaf=a1`)).progress.freshness).toBe(0);
  });

  it.each([["a2", "other-branch"], ["missing", "unknown"]])("distinguishes a checkpoint at %s", async (tip, result) => {
    await writeFile(path.join(dir, "status.md"), `<!-- pv-status ${SESSION_ID} u1 ${tip} -->\n# 規劃中 · 登入\n\n更新：2026-12-30T00:00:00Z\n\n進度`);
    expect((await get(session)).progress.freshness).toBe(result);
  });

  it.each(["devlog.md", "status.md"])("never serves a symbolic link at %s", async name => {
    const file = path.join(dir, name);
    await writeFile(path.join(root, "secret"), "secret");
    await unlink(file);
    await symlink(path.join(root, "secret"), file);
    expect((await get(session)).progress?.log ?? null).toBeNull();
  });
});
