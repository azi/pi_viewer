import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isSafeSessionId, isWorkspaceOf, localDate, parseWorkspaceDirName, sanitizeTopic, workspaceDirName } from "../../src/core/workspace-name.js";
import { ensureWorkspace, findWorkspace, listFiles, resolveInside, WorkspaceConflictError, WorkspaceError } from "../../extension/workspace.js";

const ID = "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee";
const OTHER = "0190ffff-0000-7000-8000-000000000001";

describe("workspace naming", () => {
  it.each([
    ["Redis Cluster", "redis-cluster"],
    ["需求 分析", "需求-分析"],
    ["API/設計:v2", "api-設計-v2"],
    ["../../etc/passwd", "etc-passwd"],
    ["snake_case_topic", "snake-case-topic"],
    ["  ..hidden.. ", "hidden"],
    ["a\u202Eevil\u0007", "aevil"],
    ["ＡＢＣ全形", "abc全形"],
    ["portfolio-1-%", "portfolio-1"],
    ["issue #12 50%off", "issue-12-50-off"],
  ])("sanitizeTopic(%j) = %j", (input, expected) => {
    expect(sanitizeTopic(input)).toBe(expected);
  });

  it("rejects topics with nothing usable and caps length", () => {
    expect(sanitizeTopic("///")).toBeNull();
    expect(sanitizeTopic("---")).toBeNull();
    expect(sanitizeTopic("")).toBeNull();
    expect(Array.from(sanitizeTopic("字".repeat(80))!).length).toBe(50);
  });

  it("builds and parses folder names; id is the only link", () => {
    const name = workspaceDirName("2026-10-01", "Redis Cluster", ID);
    expect(name).toBe(`2026-10-01_redis-cluster_${ID}`);
    expect(parseWorkspaceDirName(name)).toEqual({ date: "2026-10-01", topic: "redis-cluster", sessionId: ID });
    expect(isWorkspaceOf(name, ID)).toBe(true);
    expect(isWorkspaceOf(`2026-10-01_x_prefix${ID}`, ID)).toBe(false);
    expect(isWorkspaceOf("notes.md", ID)).toBe(false);
  });

  it("refuses unsafe session ids", () => {
    expect(isSafeSessionId(ID)).toBe(true);
    for (const bad of ["../x", "a/b", "", ".hidden", "a..b", "a_b"]) expect(isSafeSessionId(bad)).toBe(false);
    expect(() => workspaceDirName("2026-10-01", "t", "../x")).toThrow();
  });

  it("uses the local calendar date of the session", () => {
    expect(localDate("2026-10-01T10:00:00", new Date())).toBe("2026-10-01");
    expect(localDate("garbage", new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("workspace filesystem", () => {
  let study: string;
  beforeEach(() => {
    study = mkdtempSync(path.join(tmpdir(), "pv-study-"));
  });
  afterEach(() => rmSync(study, { recursive: true, force: true }));

  const session = { id: ID, createdAt: "2026-10-01T10:00:00" };

  it("creates <date>_<topic>_<id>/{inbox,output} on first use only", async () => {
    expect(await findWorkspace(study, ID)).toBeNull();
    const { workspace, created } = await ensureWorkspace(study, session, "Redis Cluster");
    expect(created).toBe(true);
    expect(workspace.name).toBe(`2026-10-01_redis-cluster_${ID}`);
    expect((await readdir(workspace.dir)).sort()).toEqual(["inbox", "output"]);
  });

  it("never renames an existing workspace (rename / resume keep the folder)", async () => {
    const first = await ensureWorkspace(study, session, "original");
    const again = await ensureWorkspace(study, session, "renamed session");
    expect(again.created).toBe(false);
    expect(again.workspace.dir).toBe(first.workspace.dir);
    expect(await readdir(path.join(study, "sessions"))).toHaveLength(1);
  });

  it("gives a fork (new session id) its own folder", async () => {
    const a = await ensureWorkspace(study, session, "topic");
    const b = await ensureWorkspace(study, { id: OTHER, createdAt: session.createdAt }, "topic");
    expect(b.workspace.dir).not.toBe(a.workspace.dir);
  });

  it("requires a topic to create, but not to reuse", async () => {
    await expect(ensureWorkspace(study, session, null)).rejects.toBeInstanceOf(WorkspaceError);
    await ensureWorkspace(study, session, "t");
    await expect(ensureWorkspace(study, session, null)).resolves.toMatchObject({ created: false });
  });

  it("reports duplicates instead of choosing one", async () => {
    mkdirSync(path.join(study, "sessions", `2026-10-01_a_${ID}`), { recursive: true });
    mkdirSync(path.join(study, "sessions", `2026-10-02_b_${ID}`), { recursive: true });
    await expect(findWorkspace(study, ID)).rejects.toBeInstanceOf(WorkspaceConflictError);
    await expect(ensureWorkspace(study, session, "c")).rejects.toBeInstanceOf(WorkspaceConflictError);
  });

  it("ignores symlinked workspace folders", async () => {
    const outside = mkdtempSync(path.join(tmpdir(), "pv-outside-"));
    mkdirSync(path.join(study, "sessions"), { recursive: true });
    symlinkSync(outside, path.join(study, "sessions", `2026-10-01_link_${ID}`));
    expect(await findWorkspace(study, ID)).toBeNull();
    rmSync(outside, { recursive: true, force: true });
  });

  it("resolves inbox files only inside the inbox", async () => {
    const { workspace } = await ensureWorkspace(study, session, "t");
    writeFileSync(path.join(workspace.inbox, "req.xlsx"), "x");
    mkdirSync(path.join(workspace.inbox, "sub"));
    writeFileSync(path.join(workspace.inbox, "sub", "a.md"), "x");
    writeFileSync(path.join(study, "secret.txt"), "secret");
    symlinkSync(path.join(study, "secret.txt"), path.join(workspace.inbox, "link.txt"));

    expect(await resolveInside(workspace.inbox, "req.xlsx")).toMatch(/req\.xlsx$/);
    expect(await resolveInside(workspace.inbox, "@sub/a.md")).toMatch(/sub\/a\.md$/);
    for (const bad of ["../../secret.txt", "/etc/passwd", "link.txt", "missing.md", "sub", ""]) {
      await expect(resolveInside(workspace.inbox, bad)).rejects.toBeInstanceOf(WorkspaceError);
    }
  });

  it("lists regular files two levels deep, skipping dotfiles and symlinks", async () => {
    const { workspace } = await ensureWorkspace(study, session, "t");
    writeFileSync(path.join(workspace.output, "b.md"), "bb");
    writeFileSync(path.join(workspace.output, "a.html"), "a");
    writeFileSync(path.join(workspace.output, ".a.md.tmp"), "tmp");
    mkdirSync(path.join(workspace.output, "assets"));
    writeFileSync(path.join(workspace.output, "assets", "x.png"), "png");
    symlinkSync("/etc/hostname", path.join(workspace.output, "link"));
    expect((await listFiles(workspace.output)).map((f) => f.name)).toEqual(["a.html", "assets/x.png", "b.md"]);
    expect(await listFiles(path.join(study, "missing"))).toEqual([]);
  });
});
