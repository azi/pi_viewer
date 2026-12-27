/**
 * Filesystem side of session workspaces. Every path handed out here is
 * derived from the study root and a validated session id; user-supplied
 * names are resolved only inside the workspace and never follow symlinks out.
 */
import { lstat, mkdir, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  INBOX_SUBDIR,
  isSafeSessionId,
  isWorkspaceOf,
  localDate,
  OUTPUT_SUBDIR,
  SESSIONS_SUBDIR,
  workspaceDirName,
} from "../src/core/workspace-name.js";

export interface Workspace {
  dir: string;
  inbox: string;
  output: string;
  name: string;
}

export interface SessionRef {
  id: string;
  /** ISO creation time from the session header. */
  createdAt?: string;
}

export class WorkspaceError extends Error {}

/** More than one folder claims the same session id. Never pick one silently. */
export class WorkspaceConflictError extends WorkspaceError {
  constructor(readonly dirs: string[]) {
    super(`多個資料夾對應同一個 Session，請手動保留一個後再試：\n${dirs.map((d) => `  - ${d}`).join("\n")}`);
  }
}

function toWorkspace(dir: string): Workspace {
  return { dir, inbox: path.join(dir, INBOX_SUBDIR), output: path.join(dir, OUTPUT_SUBDIR), name: path.basename(dir) };
}

export function sessionsRoot(studyDir: string): string {
  return path.join(studyDir, SESSIONS_SUBDIR);
}

/** Find the workspace of a session by id. Symlinked folders are ignored. */
export async function findWorkspace(studyDir: string, sessionId: string): Promise<Workspace | null> {
  if (!isSafeSessionId(sessionId)) throw new WorkspaceError(`Session ID 含有不安全字元：${sessionId}`);
  let entries;
  try {
    entries = await readdir(sessionsRoot(studyDir), { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  const matches = entries.filter((e) => e.isDirectory() && isWorkspaceOf(e.name, sessionId)).map((e) => path.join(sessionsRoot(studyDir), e.name));
  if (matches.length > 1) throw new WorkspaceConflictError(matches.sort());
  return matches.length ? toWorkspace(matches[0]) : null;
}

/**
 * Return the existing workspace (never renamed), or create one named with
 * `topic`. Throws WorkspaceError when a new one is needed but no topic is usable.
 */
export async function ensureWorkspace(
  studyDir: string,
  session: SessionRef,
  topic: string | null | undefined,
): Promise<{ workspace: Workspace; created: boolean }> {
  const existing = await findWorkspace(studyDir, session.id);
  if (existing) {
    await mkdir(existing.inbox, { recursive: true });
    await mkdir(existing.output, { recursive: true });
    return { workspace: existing, created: false };
  }
  if (!topic?.trim()) throw new WorkspaceError("需要主題才能建立工作目錄");
  const name = workspaceDirName(localDate(session.createdAt), topic, session.id);
  const root = sessionsRoot(studyDir);
  await mkdir(root, { recursive: true });
  const dir = path.join(root, name);
  try {
    await mkdir(dir); // not recursive: fails if a concurrent call created it
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  // Re-check by id so a racing creation with another topic is reported, not duplicated.
  const found = await findWorkspace(studyDir, session.id);
  const workspace = found ?? toWorkspace(dir);
  await mkdir(workspace.inbox, { recursive: true });
  await mkdir(workspace.output, { recursive: true });
  return { workspace, created: true };
}

export interface FileInfo {
  /** Path relative to the listed folder, using "/". */
  name: string;
  path: string;
  bytes: number;
  modifiedAt: Date;
}

const MAX_LIST = 500;

/** Regular files under `dir` (two levels deep), skipping dotfiles and symlinks. */
export async function listFiles(dir: string, depth = 2): Promise<FileInfo[]> {
  const out: FileInfo[] = [];
  const walk = async (current: string, prefix: string, level: number) => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      throw err;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= MAX_LIST || e.name.startsWith(".")) continue;
      const full = path.join(current, e.name);
      if (e.isFile()) {
        const st = await stat(full);
        out.push({ name: prefix + e.name, path: full, bytes: st.size, modifiedAt: st.mtime });
      } else if (e.isDirectory() && level < depth) {
        await walk(full, `${prefix}${e.name}/`, level + 1);
      }
    }
  };
  await walk(dir, "", 1);
  return out;
}

/**
 * Resolve a user-given file name inside `baseDir`. Rejects absolute paths,
 * "..", and anything whose real path leaves `baseDir`.
 */
export async function resolveInside(baseDir: string, name: string): Promise<string> {
  const cleaned = name.trim().replace(/^@/, "");
  if (!cleaned || cleaned.includes("\0") || path.isAbsolute(cleaned) || cleaned.split(/[\\/]/).includes("..")) {
    throw new WorkspaceError(`檔名不合法：${name}`);
  }
  const base = await realpath(baseDir);
  const candidate = path.resolve(base, cleaned);
  let real: string;
  try {
    real = await realpath(candidate);
  } catch {
    throw new WorkspaceError(`找不到檔案：${cleaned}`);
  }
  if (!real.startsWith(base + path.sep)) throw new WorkspaceError(`檔案不在工作目錄內：${cleaned}`);
  const st = await lstat(real);
  if (!st.isFile()) throw new WorkspaceError(`不是一般檔案：${cleaned}`);
  return real;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
