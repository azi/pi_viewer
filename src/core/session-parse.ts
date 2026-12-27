/**
 * Read-only parsing of Pi session JSONL files.
 *
 * Mirrors the rules in Pi's session-manager (docs/session-format.md) without
 * ever writing back: legacy files are normalized in memory only.
 *
 * - The header line (`type: "session"`) carries the session id and cwd.
 * - Entries form a tree via id/parentId; the active leaf is the last entry
 *   in the file (same as Pi's `_buildIndex`).
 * - Version 1 files have no ids; entries are chained linearly in file order.
 */
import type { Entry, ParseWarnings, RawEntry, SessionHeader } from "./types.js";

export interface ParsedSession {
  header: SessionHeader;
  entries: Entry[];
  byId: Map<string, Entry>;
  childCount: Map<string, number>;
  warnings: ParseWarnings;
}

export class SessionParseError extends Error {}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Split JSONL text into raw entries, tolerating corrupt and partial lines. */
export function parseJsonl(text: string): { raw: RawEntry[]; warnings: ParseWarnings } {
  const warnings: ParseWarnings = { skippedLines: 0, unterminatedTail: false };
  const raw: RawEntry[] = [];
  const lines = text.split("\n");
  // When the file does not end with "\n", the final segment may be a line
  // Pi has not finished writing. Keep it only if it is already valid JSON.
  const tail = text.endsWith("\n") ? null : lines.pop() ?? null;

  const accept = (line: string): boolean => {
    try {
      const value: unknown = JSON.parse(line);
      if (isObject(value) && typeof value.type === "string") {
        raw.push(value as RawEntry);
        return true;
      }
    } catch {
      // fall through
    }
    return false;
  };

  for (const line of lines) {
    if (!line.trim()) continue;
    if (!accept(line)) warnings.skippedLines++;
  }
  if (tail !== null && tail.trim() && !accept(tail)) warnings.unterminatedTail = true;
  return { raw, warnings };
}

export function parseSession(text: string): ParsedSession {
  const { raw, warnings } = parseJsonl(text);
  const headerRaw = raw.find((e) => e.type === "session");
  if (!headerRaw || typeof headerRaw.id !== "string" || !headerRaw.id) {
    throw new SessionParseError("missing session header");
  }
  const version = typeof headerRaw.version === "number" ? headerRaw.version : 1;
  const header: SessionHeader = {
    id: headerRaw.id,
    version,
    timestamp: typeof headerRaw.timestamp === "string" ? headerRaw.timestamp : undefined,
    cwd: typeof headerRaw.cwd === "string" ? headerRaw.cwd : undefined,
    parentSession: typeof headerRaw.parentSession === "string" ? headerRaw.parentSession : undefined,
  };

  const body = raw.filter((e) => e !== headerRaw && e.type !== "session");
  // v1 files (or any file whose entries lack ids) are linear: chain in order.
  const linear = version < 2 || body.some((e) => typeof e.id !== "string" || !e.id);

  const entries: Entry[] = [];
  const byId = new Map<string, Entry>();
  let prevId: string | null = null;
  body.forEach((e, index) => {
    let id: string;
    let parentId: string | null;
    if (linear) {
      id = `line-${index}`;
      parentId = prevId;
    } else {
      id = e.id as string;
      parentId = typeof e.parentId === "string" && e.parentId ? e.parentId : null;
    }
    const entry: Entry = { ...e, id, parentId, index };
    entries.push(entry);
    byId.set(id, entry); // a duplicated id resolves to its latest occurrence, like Pi
    prevId = id;
  });

  const childCount = new Map<string, number>();
  for (const e of entries) {
    if (e.parentId && byId.has(e.parentId)) {
      childCount.set(e.parentId, (childCount.get(e.parentId) ?? 0) + 1);
    }
  }
  return { header, entries, byId, childCount, warnings };
}

/** The leaf Pi resumes: the last entry in the file. */
export function defaultLeafId(session: ParsedSession): string | null {
  return session.entries.at(-1)?.id ?? null;
}

/** Leaves (entries without children), newest first by file position. */
export function leafEntries(session: ParsedSession): Entry[] {
  return session.entries.filter((e) => !session.childCount.has(e.id)).reverse();
}

/** Root-to-leaf path. Guards against cycles in hand-edited files. */
export function pathToLeaf(session: ParsedSession, leafId: string | null): Entry[] {
  if (!leafId) return [];
  const path: Entry[] = [];
  const seen = new Set<string>();
  let current = session.byId.get(leafId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.push(current);
    current = current.parentId ? session.byId.get(current.parentId) : undefined;
  }
  return path.reverse();
}

/** Latest name from session_info entries in file order; "" clears it. */
export function sessionName(session: ParsedSession): string | null {
  let name: string | null = null;
  for (const e of session.entries) {
    if (e.type === "session_info") {
      name = typeof e.name === "string" && e.name.trim() ? e.name.trim() : null;
    }
  }
  return name;
}

/** Current label per target entry id. */
export function labelsByTarget(session: ParsedSession): Map<string, string> {
  const labels = new Map<string, string>();
  for (const e of session.entries) {
    if (e.type !== "label" || typeof e.targetId !== "string") continue;
    if (typeof e.label === "string" && e.label) labels.set(e.targetId, e.label);
    else labels.delete(e.targetId);
  }
  return labels;
}
