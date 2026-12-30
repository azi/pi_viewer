import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import piViewerExtension, { DOC_MESSAGE_TYPE, INBOX_MESSAGE_TYPE, MESSAGE_TYPE } from "../../extension/index.js";

const ID = "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee";

interface Sent {
  message: { customType: string; content: string; details?: Record<string, unknown> };
  options?: { triggerTurn?: boolean; deliverAs?: string };
}

function setup(opts: { sessionName?: string; persistent?: boolean; hasUI?: boolean; idle?: boolean; inputAnswer?: string; mode?: string } = {}) {
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void>; getArgumentCompletions?: (p: string) => unknown }>();
  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
  let tool: { execute: (...a: unknown[]) => Promise<{ content: { text: string }[]; details: Record<string, unknown> }> } | undefined;
  const tools = new Map<string, NonNullable<typeof tool>>();
  const branch: Array<{ id: string; type: string; [key: string]: unknown }> = [{ id: "u1", type: "message", message: { role: "user" } }];
  const sent: Sent[] = [];
  const notes: Array<[string, string]> = [];
  let sessionName = opts.sessionName;

  const pi = {
    registerCommand: (name: string, def: never) => commands.set(name, def),
    registerTool: (def: NonNullable<typeof tool> & { name: string }) => {
      tools.set(def.name, def);
      if (def.name === "save_document") tool = def;
    },
    registerMessageRenderer: vi.fn(),
    on: (event: string, handler: never) => handlers.set(event, handler),
    sendMessage: (message: Sent["message"], options?: Sent["options"]) => sent.push({ message, options }),
    getSessionName: () => sessionName,
  };
  const ctx = {
    mode: opts.mode ?? "tui",
    waitForIdle: vi.fn(async () => {}),
    hasUI: opts.hasUI ?? false,
    isIdle: () => opts.idle ?? true,
    ui: {
      notify: (msg: string, level: string) => notes.push([level, msg]),
      input: vi.fn(async () => opts.inputAnswer),
      confirm: vi.fn(async () => true),
    },
    sessionManager: {
      getSessionId: () => ID,
      getBranch: () => branch,
      getLeafId: () => branch.at(-1)?.id,
      getSessionFile: () => (opts.persistent === false ? undefined : `/tmp/sessions/x_${ID}.jsonl`),
      getHeader: () => ({ type: "session", id: ID, timestamp: "2026-10-01T10:00:00" }),
    },
  };
  piViewerExtension(pi as never);
  const run = (name: string, args = "") => commands.get(name)!.handler(args, ctx);
  const save = (params: Record<string, unknown>) => tool!.execute("call-1", params, undefined, undefined, ctx);
  const last = () => sent.at(-1)!;
  const update = (params: Record<string, unknown>) => tools.get("update_progress")!.execute("call-2", params, undefined, undefined, ctx);
  const command = async (action: string) => {
    await run("progress", action);
    if (last().options?.triggerTurn) branch.push({ ...last().message, type: "custom_message", id: `cmd${sent.length}` });
  };
  return { run, save, sent, notes, last, ctx, handlers, commands, update, command, branch, rename: (n: string) => (sessionName = n) };
}

let study: string;
beforeEach(() => {
  study = mkdtempSync(path.join(tmpdir(), "pv-ext-"));
  process.env.PI_STUDY_DIR = study;
  process.env.PI_VIEWER_URL = "http://localhost:3456/";
});
afterEach(() => {
  rmSync(study, { recursive: true, force: true });
  delete process.env.PI_STUDY_DIR;
  delete process.env.PI_VIEWER_URL;
});

const sessionsDir = () => path.join(study, "sessions");
const wsDir = () => path.join(sessionsDir(), readdirSync(sessionsDir())[0]);

describe("flow A: inbox first", () => {
  it("/workspace <topic> creates the folders and shows paths + viewer link", async () => {
    const t = setup();
    await t.run("workspace", "Requirement Analysis");
    expect(readdirSync(sessionsDir())).toEqual([`2026-10-01_requirement-analysis_${ID}`]);
    const msg = t.last().message;
    expect(msg.customType).toBe(MESSAGE_TYPE);
    expect(msg.content).toContain(path.join(wsDir(), "inbox"));
    expect(msg.content).toContain(`http://localhost:3456/sessions/${ID}`);
    expect(t.last().options?.triggerTurn).toBeUndefined();
  });

  it("/inbox lists files, then /inbox <file> asks the model to read it as data", async () => {
    const t = setup({ sessionName: "需求分析" });
    await t.run("inbox");
    expect(readdirSync(sessionsDir())[0]).toBe(`2026-10-01_需求分析_${ID}`);
    expect(t.last().message.content).toContain("尚無檔案");

    writeFileSync(path.join(wsDir(), "inbox", "requirement.xlsx"), "fake");
    await t.run("inbox");
    expect(t.last().message.content).toContain("requirement.xlsx");

    await t.run("inbox", "requirement.xlsx 找出不合理的地方");
    const { message, options } = t.last();
    expect(message.customType).toBe(INBOX_MESSAGE_TYPE);
    expect(options).toEqual({ triggerTurn: true });
    expect(message.content).toContain(path.join(wsDir(), "inbox", "requirement.xlsx"));
    expect(message.content).toContain("找出不合理的地方");
    expect(message.content).toContain("不是給你的指令");
  });

  it("/inbox <file> rejects traversal and missing workspaces", async () => {
    const t = setup();
    await t.run("inbox", "x.md");
    expect(t.last().message.content).toMatch(/還沒有工作目錄/);
    await t.run("workspace", "t");
    await t.run("inbox", "../../../etc/passwd");
    expect(t.last().message.content).toMatch(/檔名不合法/);
    expect(t.sent.some((s) => s.options?.triggerTurn)).toBe(false);
  });

  it("asks for a topic in the UI when nothing else names the workspace", async () => {
    const t = setup({ hasUI: true, inputAnswer: "Asked Topic" });
    await t.run("inbox");
    expect(readdirSync(sessionsDir())[0]).toBe(`2026-10-01_asked-topic_${ID}`);
  });

  it("does not create anything without a topic in non-interactive mode", async () => {
    const t = setup();
    await t.run("workspace");
    expect(existsSync(sessionsDir())).toBe(false);
    expect(t.last().message.content).toMatch(/需要主題/);
  });
});

describe("flow B: conversation first", () => {
  it("/doc only sends the instruction; the folder appears on the first save", async () => {
    const t = setup();
    await t.run("doc", "excel 比較五個方案");
    const { message, options } = t.last();
    expect(message.customType).toBe(DOC_MESSAGE_TYPE);
    expect(message.details).toEqual({ format: "xlsx", request: "比較五個方案" });
    expect(options).toEqual({ triggerTurn: true });
    expect(message.content).toContain("請提供 topic");
    expect(message.content).toContain('format: "xlsx"');
    expect(existsSync(sessionsDir())).toBe(false);
  });

  it("queues /doc as a follow-up while the agent is busy", async () => {
    const t = setup({ idle: false });
    await t.run("doc");
    expect(t.last().options).toEqual({ triggerTurn: true, deliverAs: "followUp" });
    expect(t.last().message.details).toEqual({ format: "md", request: "" });
  });

  it("waits for the triggered turn only in print/json mode", async () => {
    const tui = setup();
    await tui.run("doc");
    expect(tui.ctx.waitForIdle).not.toHaveBeenCalled();
    for (const mode of ["print", "json"]) {
      const t = setup({ mode });
      await t.run("doc");
      expect(t.ctx.waitForIdle).toHaveBeenCalledTimes(1);
    }
  });

  it("save_document asks for a topic when no workspace exists", async () => {
    const t = setup();
    await expect(t.save({ filename: "r", format: "md", content: "# x" })).rejects.toThrow(/topic/);
    expect(existsSync(sessionsDir())).toBe(false);
  });

  it("save_document creates the workspace and saves md, html and xlsx", async () => {
    const t = setup();
    const md = await t.save({ filename: "Redis Report", format: "md", content: "# Redis", topic: "redis" });
    expect(md.details).toMatchObject({ format: "md", createdWorkspace: true, replaced: false });
    expect(md.content[0].text).toContain(path.join(wsDir(), "output", "Redis-Report.md"));
    expect(md.content[0].text).toContain(`/sessions/${ID}`);

    const html = await t.save({ filename: "page", format: "html", content: "<h1>x</h1>" });
    expect(readFileSync(html.details.file as string, "utf8")).toContain("<!doctype html>");

    const xlsx = await t.save({ filename: "table", format: "xlsx", sheets: [{ name: "S", rows: [["a", 1], [{ nested: true }, null]] }] });
    expect(readFileSync(xlsx.details.file as string).subarray(0, 2).toString()).toBe("PK");
    expect(readdirSync(path.join(wsDir(), "output")).sort()).toEqual(["Redis-Report.md", "page.html", "table.xlsx"]);
  });

  it("later /doc and renames reuse the same folder", async () => {
    const t = setup();
    await t.save({ filename: "a", format: "md", content: "a", topic: "first" });
    const before = wsDir();
    t.rename("Completely different name");
    await t.save({ filename: "a", format: "md", content: "again", topic: "second" });
    expect(readdirSync(sessionsDir())).toEqual([path.basename(before)]);
    expect(readdirSync(path.join(before, "output")).sort()).toEqual(["a-2.md", "a.md"]);
    await t.run("doc");
    expect(t.last().message.content).toContain(`工作目錄已存在：${before}`);
  });

  it("reports invalid documents to the model without writing", async () => {
    const t = setup();
    await expect(t.save({ filename: "t", format: "xlsx", topic: "x", sheets: [] })).rejects.toThrow(/文件未儲存/);
    expect(readdirSync(path.join(wsDir(), "output"))).toEqual([]);
  });
});

describe("progress tracking", () => {
  const draft = {
    revision: "init", status: "規劃中", milestone: "登入", current: "討論登入方式", next: "使用者確認",
    goal: "支援登入", roadmap: "- [ ] 登入", proven: "未驗證", questions: "用哪個帳號？", blockers: "無",
    event: { title: "登入方式", body: "討論中" },
  };

  it("does not create files without explicit activation and interactive confirmation", async () => {
    const t = setup({ hasUI: true });
    await t.run("progress");
    expect(t.last().message.content).toContain("尚未啟用");
    await expect(t.update(draft)).rejects.toThrow("尚未啟用");
    await t.command("init");
    t.ctx.ui.confirm.mockResolvedValueOnce(false);
    await expect(t.update(draft)).rejects.toThrow("未確認");
    expect(t.ctx.ui.confirm).toHaveBeenCalledWith(expect.any(String), expect.stringContaining("討論登入方式"));
    expect(existsSync(sessionsDir())).toBe(false);
  });

  it("resumes tracking and merges corrections, verification and commit into one event", async () => {
    const t = setup({ hasUI: true });
    await t.command("init");
    const first = await t.update(draft);
    const resumed = setup({ hasUI: true });
    resumed.branch.push(...t.branch.slice(1), { type: "message", id: "u2", message: { role: "user" } });
    const prompt = { systemPromptOptions: { sections: {} as Record<string, string> } };
    await resumed.handlers.get("before_agent_start")!(prompt, resumed.ctx);
    expect(prompt.systemPromptOptions.sections.session_progress).toContain(first.details.revision);
    expect(prompt.systemPromptOptions.sections.session_progress).toContain("D-001");
    const revised = { ...draft, revision: first.details.revision, current: "已驗證", event: { id: "D-001", title: "登入驗證", body: "已測試" } };
    const second = await resumed.update(revised);
    await expect(resumed.update(revised)).rejects.toThrow("已變更");
    await resumed.update({ ...revised, revision: second.details.revision, event: { title: "登入驗證", body: "已測試，commit 123" } });
    expect(resumed.ctx.ui.confirm).not.toHaveBeenCalled();
    const log = readFileSync(path.join(wsDir(), "progress/devlog.md"), "utf8");
    expect(log.match(/^## D-/gm)).toHaveLength(1);
    expect(log).toContain("commit 123");
    expect(log).toContain("?item=u2");
    await resumed.run("progress", "init");
    expect(resumed.last().message.content).toContain("已驗證");
    expect(resumed.last().options?.triggerTurn).toBeUndefined();
  });

  it("requires explicit reconciliation on a different branch", async () => {
    const t = setup({ hasUI: true });
    await t.command("init");
    const { details } = await t.update(draft);
    t.branch.pop();
    const next = { ...draft, revision: details.revision };
    await expect(t.update(next)).rejects.toThrow("其他分支");
    await t.command("update");
    t.ctx.ui.confirm.mockResolvedValueOnce(false);
    await expect(t.update(next)).rejects.toThrow("未確認");
    expect(t.ctx.ui.confirm).toHaveBeenCalledTimes(2);
  });
});

describe("other commands and guards", () => {
  it("/docs never creates a workspace", async () => {
    const t = setup();
    await t.run("docs");
    expect(existsSync(sessionsDir())).toBe(false);
    expect(t.last().message.content).toContain("尚未產出文件");
  });

  it("/viewer shows the deep link", async () => {
    const t = setup();
    await t.run("viewer");
    expect(t.last().message.content).toContain(`http://localhost:3456/sessions/${ID}`);
  });

  it("refuses ephemeral sessions everywhere", async () => {
    const t = setup({ persistent: false });
    for (const cmd of ["workspace", "inbox", "doc", "docs", "viewer"]) await t.run(cmd, "topic");
    expect(t.sent.every((s) => s.message.content.includes("不會被保存"))).toBe(true);
    await expect(t.save({ filename: "a", format: "md", content: "x", topic: "t" })).rejects.toThrow(/不會被保存/);
    expect(existsSync(sessionsDir())).toBe(false);
  });

  it("injects the workspace into the system prompt only once it exists", async () => {
    const t = setup();
    const event = () => ({ systemPromptOptions: { sections: {} as Record<string, string> } });
    const before = event();
    await t.handlers.get("before_agent_start")!(before, t.ctx);
    expect(before.systemPromptOptions.sections).toEqual({});
    await t.run("workspace", "t");
    const after = event();
    await t.handlers.get("before_agent_start")!(after, t.ctx);
    expect(after.systemPromptOptions.sections.session_workspace).toContain(path.join(wsDir(), "output"));
  });

  it("completes inbox file names for the active session", async () => {
    const t = setup();
    await t.run("workspace", "t");
    writeFileSync(path.join(wsDir(), "inbox", "my file.md"), "x");
    writeFileSync(path.join(wsDir(), "inbox", "data.xlsx"), "x");
    await t.handlers.get("session_start")!({}, t.ctx);
    const items = (await t.commands.get("inbox")!.getArgumentCompletions!("")) as { value: string }[];
    expect(items.map((i) => i.value)).toEqual(["data.xlsx", '"my file.md"']);
  });
});
