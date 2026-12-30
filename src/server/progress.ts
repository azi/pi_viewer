import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { ProgressSnapshot } from "../core/types.js";
import { SESSIONS_SUBDIR } from "../core/workspace-name.js";

/** Only the extension's two fixed file names are readable; no write/recovery on the Viewer side. */
async function text(dir: string, file: string, limit: number) {
  const target = path.join(dir, file);
  const st = await lstat(target);
  if (!st.isFile() || st.size > limit || await realpath(target) !== target) throw new Error("Invalid progress file");
  return readFile(target, "utf8");
}

export async function readStatus(root: string, name: string, id: string): Promise<ProgressSnapshot | null> {
  const dir = path.join(root, SESSIONS_SUBDIR, name, "progress");
  try {
    if (!(await lstat(dir)).isDirectory() || await realpath(dir) !== dir) return null;
    const status = await text(dir, "status.md", 128 * 1024);
    const match = /^<!-- pv-status ([\w.-]+) ([\w.-]+) ([\w.-]+) -->\n# (.+?) · (.+)\n\n更新：([^\n]+)\n\n/.exec(status);
    if (!match || match[1] !== id || !Number.isFinite(Date.parse(match[6]))) return null;
    const [, , entryId, branch, state, milestone, updated] = match;
    return { entryId, branch, state, milestone, updated, body: status.slice(match[0].length) };
  } catch {
    return null;
  }
}

export async function readLog(root: string, name: string): Promise<string | null> {
  try {
    const dir = path.join(root, SESSIONS_SUBDIR, name, "progress");
    return await text(dir, "devlog.md", 2 * 1024 * 1024);
  } catch {
    return null;
  }
}
