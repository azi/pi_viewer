import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commitProgress, prepareProgress, readProgress, type ProgressInput } from "../../extension/progress.js";
import { ensureWorkspace, type Workspace } from "../../extension/workspace.js";

const source = { sessionId: "test-123", entryId: "u1", branch: "a1" };
const draft: ProgressInput = {
  revision: "init", milestone: "M1", status: "實作中", current: "修改登入", next: "驗證登入", goal: "提供登入",
  roadmap: "- [ ] 登入", proven: "未測試", questions: "無", blockers: "無", event: { title: "登入", body: "設計" },
};
const first = prepareProgress(null, draft, source);
const second = prepareProgress(first, { ...draft, revision: first.revision, event: { title: "測試", body: "加入測試" } }, source);
let root: string;
let ws: Workspace;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "progress-"));
  ws = (await ensureWorkspace(root, { id: source.sessionId }, "test")).workspace;
  dir = path.join(ws.dir, "progress");
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("session progress files", () => {
  it("keeps stable event IDs, with newest work first; retrying a commit is safe", async () => {
    await commitProgress(ws, null, first);
    await commitProgress(ws, first, second);
    await commitProgress(ws, first, second);
    const stored = await readProgress(ws, source.sessionId);
    expect(stored).toEqual(second);
    expect(stored?.log.match(/^## D-\d+/gm)).toEqual(["## D-002", "## D-001"]);
    expect(() => prepareProgress(first, { ...draft, revision: first.revision, event: { ...draft.event!, id: "D-042" } }, source)).toThrow("找不到");
  });

  it("serializes competing updates and rejects stale snapshots", async () => {
    await commitProgress(ws, null, first);
    const other = prepareProgress(first, { ...draft, revision: first.revision, current: "不同結果" }, source);
    const results = await Promise.allSettled([commitProgress(ws, first, second), commitProgress(ws, first, other)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect([second, other]).toContainEqual(await readProgress(ws, source.sessionId));
  });

  it("recovers an interrupted write without duplicating an event", async () => {
    await commitProgress(ws, null, first);
    const hash = (s: string) => createHash("sha256").update(s).digest("hex");
    const before = { status: hash(first.status), log: hash(first.log) };
    await writeFile(path.join(dir, ".pending.json"), JSON.stringify({ before, next: second }));
    await writeFile(path.join(dir, "devlog.md"), second.log);
    expect(await readProgress(ws, source.sessionId)).toEqual(second);
    expect(await readProgress(ws, source.sessionId)).toEqual(second);
  });

  it("does not overwrite a manual edit or reinitialize an incomplete pair", async () => {
    await commitProgress(ws, null, first);
    const file = path.join(dir, "status.md");
    await writeFile(file, first.status + "edited");
    await expect(commitProgress(ws, first, second)).rejects.toThrow("已變更");
    expect(await readFile(file, "utf8")).toBe(first.status + "edited");
    await unlink(file);
    await expect(commitProgress(ws, null, first)).rejects.toThrow("不完整");
  });

  it("refuses linked progress directories and linked files", async () => {
    await symlink(root, dir);
    await expect(commitProgress(ws, null, first)).rejects.toThrow("實體目錄");
    await unlink(dir);
    await commitProgress(ws, null, first);
    const file = path.join(dir, "status.md");
    await unlink(file);
    await symlink(path.join(dir, "devlog.md"), file);
    await expect(readProgress(ws, source.sessionId)).rejects.toThrow("一般檔案");
  });
});
