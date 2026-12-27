/**
 * Session workspace naming rules, shared by the Pi extension (writes) and the
 * Viewer (reads). No filesystem access here.
 *
 *   <study>/sessions/<YYYY-MM-DD>_<topic>_<session-id>/{inbox,output}/
 *
 * The session id is the only link between a workspace and its session; the
 * date and topic are for humans browsing the folder.
 */

export const SESSIONS_SUBDIR = "sessions";
export const INBOX_SUBDIR = "inbox";
export const OUTPUT_SUBDIR = "output";

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/;
const MAX_TOPIC_CHARS = 50;
// Path separators, characters Windows/macOS tools choke on, URL-special "%" and "#",
// and the "_" we use as field separator.
const UNSAFE = /[\\/:*?"<>|%#_\s]+/gu;
// C0/C1 control characters and Unicode format/separator characters (bidi overrides etc.).
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Session ids are used inside a path segment; reject anything unusual. */
export function isSafeSessionId(id: string): boolean {
  return SESSION_ID.test(id) && !id.includes("..");
}

/**
 * Make a human topic safe for a folder name while keeping it readable
 * (CJK is kept). Returns null when nothing usable is left.
 */
export function sanitizeTopic(input: string): string | null {
  const cleaned = input
    .normalize("NFKC")
    .replace(CONTROL, "")
    .replace(UNSAFE, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .replace(/[A-Z]+/g, (s) => s.toLowerCase());
  const chars = Array.from(cleaned).slice(0, MAX_TOPIC_CHARS).join("").replace(/[-.]+$/g, "");
  return chars && /[\p{L}\p{N}]/u.test(chars) ? chars : null;
}

/** Local calendar date (YYYY-MM-DD) of the session's creation time. */
export function localDate(iso: string | undefined, fallback = new Date()): string {
  const d = iso ? new Date(iso) : fallback;
  const date = Number.isNaN(d.getTime()) ? fallback : d;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function workspaceDirName(date: string, topic: string, sessionId: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`invalid date: ${date}`);
  if (!isSafeSessionId(sessionId)) throw new Error(`unsafe session id: ${sessionId}`);
  const safe = sanitizeTopic(topic);
  if (!safe) throw new Error(`topic has no usable characters: ${topic}`);
  return `${date}_${safe}_${sessionId}`;
}

export interface ParsedWorkspaceName {
  date: string;
  topic: string;
  sessionId: string;
}

/** Parse a folder name; null if it does not follow the convention. */
export function parseWorkspaceDirName(name: string): ParsedWorkspaceName | null {
  const m = /^(\d{4}-\d{2}-\d{2})_(.+)_([A-Za-z0-9][A-Za-z0-9.-]{0,127})$/.exec(name);
  if (!m || !isSafeSessionId(m[3])) return null;
  return { date: m[1], topic: m[2], sessionId: m[3] };
}

/** True when `name` is the workspace folder of `sessionId`. */
export function isWorkspaceOf(name: string, sessionId: string): boolean {
  return parseWorkspaceDirName(name)?.sessionId === sessionId;
}
