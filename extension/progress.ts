import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import type { Workspace } from "./workspace.js";

const states = ["規劃中", "實作中", "驗證中", "待決定", "受阻", "暫停", "已完成"];
const field = (description: string, maxLength = 1600) => Type.String({ description, minLength: 1, maxLength });
export const ProgressParams = Type.Object({
  revision: field("Use init only for /progress init. Otherwise copy the latest revision exactly.", 64),
  milestone: field("Current milestone (single line)", 100),
  status: Type.Unsafe<string>({ type: "string", enum: states }),
  current: field("Where work stopped, in one or two sentences"),
  next: field("Next action and who owns it; do not execute it"),
  goal: field("Session goal"),
  roadmap: field("Full Markdown checklist, distinguishing deferred from active work", 6000),
  proven: field("Verified results and limits, including environment and commit when known"),
  questions: field("Open decisions or 無"),
  blockers: field("Blockers or 無"),
  event: Type.Optional(Type.Object({
    id: Type.Optional(field("Existing D-NNN for the same work, even if renamed; omit for new work", 24)),
    title: field("Stable single-line work title, not one per turn", 120),
    body: field("Complete event: background, decisions and why, outcome, verification limits and commit if known. Preserve earlier facts.", 6000),
  })),
});
export type ProgressInput = Static<typeof ProgressParams>;
export interface Source { sessionId: string; entryId: string; branch: string }
interface Snapshot { status: string; log: string }
export interface Progress extends Snapshot { revision: string; source: Source }
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const marker = /^<!-- pv-event (D-\d+) -->$/gm;
const header = "# Devlog\n\n";
const conflict = "進度檔已變更，請執行 /progress 檢查後再更新。";

function state(snapshot: Snapshot, sessionId: string): Progress {
  const match = /^<!-- pv-status (\S+) (\S+) (\S+) -->\n/.exec(snapshot.status);
  if (!match || match[1] !== sessionId || !snapshot.log.startsWith(header)) throw new Error("無法辨識進度檔或 Session 不符，已停止寫入。");
  const source = { sessionId, entryId: match[2], branch: match[3] };
  return { ...snapshot, source, revision: digest(snapshot.status + "\0" + snapshot.log) };
}

function events(log: string) {
  const matches = [...log.matchAll(marker)];
  return matches.map((m, i) => ({ id: m[1], text: log.slice(m.index, matches[i + 1]?.index) }));
}

export function progressContext(p: Progress): string {
  const recent = events(p.log).slice(0, 8).map(e => e.text.split("\n")[1]).join("\n");
  return `revision: ${p.revision}\n${p.status}\n近期事件（依 ID 更新同一件工作）：\n${recent || "無"}`;
}

/** Assemble both files before touching disk. The event body is replaced, not appended per turn. */
export function prepareProgress(old: Progress | null, input: ProgressInput, source: Source): Progress {
  if ((old?.revision ?? "init") !== input.revision) throw new Error(conflict);
  if (!states.includes(input.status) || /[\r\n]/.test(input.milestone + (input.event?.title ?? ""))) throw new Error("進度狀態或標題不合法");
  for (const value of [...Object.values(input), ...Object.values(input.event ?? {})]) {
    if (typeof value === "string" && (!value.trim() || /<!-- pv-|\0/.test(value))) throw new Error("進度欄位空白或包含保留標記");
  }
  if (!Object.values(source).every(id => /^[a-zA-Z0-9._-]{1,128}$/.test(id))) throw new Error("缺少有效的原文 ID");
  const { sessionId, entryId, branch } = source;
  const now = new Date().toISOString();
  const url = `/sessions/${sessionId}?item=${entryId}`;
  const status = [
    `<!-- pv-status ${sessionId} ${entryId} ${branch} -->\n# ${input.status} · ${input.milestone}`,
    `更新：${now}`, `## [上次停在這裡](${url})`, input.current, "## 下一步", input.next,
    "## 目標", input.goal, "## Roadmap", input.roadmap, "## 已驗證", input.proven,
    "## 待決定", input.questions, "## 受阻", input.blockers,
  ].join("\n\n") + "\n";
  let log = old?.log ?? header;
  const event = input.event;
  if (event) {
    const list = events(log);
    const existing = list.find(e => event.id ? e.id === event.id : e.text.split("\n")[1] === `## ${e.id} · ${event.title}`);
    if (event.id && !existing) throw new Error("找不到指定事件，請先確認 Devlog ID");
    const max = list.reduce((n, e) => Math.max(n, Number(e.id.slice(2))), 0);
    const id = existing?.id ?? `D-${String(max + 1).padStart(3, "0")}`;
    const block = `<!-- pv-event ${id} -->\n## ${id} · ${event.title}\n\n${now} · ${input.status} · [原文](${url})\n\n${event.body.trim()}\n\n`;
    if (existing) log = log.replace(existing.text, () => "");
    log = header + block + log.slice(header.length);
  }
  return state({ status, log }, sessionId);
}

const missing = (err: unknown) => (err as NodeJS.ErrnoException).code === "ENOENT";
async function directory(ws: Workspace, create: boolean) {
  const dir = path.join(ws.dir, "progress");
  for (const p of [path.dirname(ws.dir), ws.dir, dir]) {
    if (create && p === dir) await mkdir(dir).catch(err => { if (err.code !== "EEXIST") throw err; });
    const st = await lstat(p).catch(err => { if (!missing(err)) throw err; });
    if (!st && !create) return null;
    if (!st?.isDirectory()) throw new Error(`進度路徑不是實體目錄：${p}`);
  }
  return dir;
}

async function read(file: string): Promise<string | null> {
  try {
    if (!(await lstat(file)).isFile()) throw new Error(`進度檔不是一般檔案：${file}`);
    return await readFile(file, "utf8");
  } catch (err) {
    if (missing(err)) return null;
    throw err;
  }
}

async function publish(file: string, content: string, exclusive = false) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, content, { flag: "wx", mode: 0o600 });
    if (exclusive) await link(tmp, file);
    else await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(err => { if (!missing(err)) throw err; });
  }
}

const journal = ".pending.json";
const files = { log: "devlog.md", status: "status.md" } as const;
const keys = ["log", "status"] as const;
const fingerprint = (s: string | null) => s === null ? null : digest(s);

/** A complete, exclusively published intent survives interruption between the two renames.
 * Roll forward only if each live file is exactly the old or intended version. */
async function recover(dir: string, sessionId: string) {
  const file = path.join(dir, journal);
  const raw = await read(file);
  if (raw === null) return;
  const tx = JSON.parse(raw);
  state(tx.next, sessionId);
  // Validate the whole pair before changing either file.
  for (const key of keys) {
    const current = await read(path.join(dir, files[key]));
    if (current !== tx.next[key] && fingerprint(current) !== tx.before[key]) throw new Error(conflict);
  }
  for (const key of keys) {
    const dest = path.join(dir, files[key]);
    const current = await read(dest);
    if (current === tx.next[key]) continue;
    if (fingerprint(current) !== tx.before[key] || await read(file) !== raw) throw new Error(conflict);
    await publish(dest, tx.next[key]);
  }
  if (await read(file) === raw) await unlink(file);
}

async function load(dir: string, sessionId: string): Promise<Progress | null> {
  await recover(dir, sessionId);
  const status = await read(path.join(dir, files.status));
  const log = await read(path.join(dir, files.log));
  if (status === null && log === null) return null;
  if (status === null || log === null) throw new Error("進度檔不完整，保留原檔，請先檢查 progress/。");
  return state({ status, log }, sessionId);
}

export async function readProgress(ws: Workspace, sessionId: string) {
  const dir = await directory(ws, false);
  return dir ? withFileMutationQueue(dir, () => load(dir, sessionId)) : null;
}

export async function commitProgress(ws: Workspace, previous: Progress | null, next: Progress) {
  const dir = await directory(ws, true);
  if (!dir) throw new Error("進度目錄不存在");
  return withFileMutationQueue(dir, async () => {
    const live = await load(dir, next.source.sessionId);
    if (live?.revision === next.revision) return;
    if (live?.revision !== previous?.revision) throw new Error(conflict);
    const before = { status: fingerprint(live?.status ?? null), log: fingerprint(live?.log ?? null) };
    await publish(path.join(dir, journal), JSON.stringify({ before, next: { status: next.status, log: next.log } }), true);
    await recover(dir, next.source.sessionId);
  });
}
