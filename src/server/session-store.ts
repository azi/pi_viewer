/**
 * Discovers Pi session files under SESSIONS_DIR and caches their summaries.
 *
 * Layout: <root>/<encoded-cwd>/<timestamp>_<id>.jsonl. Only real directories
 * and regular files are followed; symlinks are skipped so nothing outside the
 * mounted root is ever read. Files are only opened for reading.
 */
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { parseSession, SessionParseError, type ParsedSession } from "../core/session-parse.js";
import { buildView, summarize } from "../core/session-view.js";
import type { ProgressView, SessionSummary, SessionView } from "../core/types.js";

interface FileRecord {
  file: string;
  mtimeMs: number;
  size: number;
  summary: SessionSummary | null;
  error?: string;
}

export interface ScanResult {
  sessions: SessionSummary[];
  invalidFiles: number;
  duplicateIds: number;
  error?: string;
}

const RESCAN_MS = 1500;
const PARSED_CACHE = 6;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function isValidSessionId(id: string): boolean {
  return ID_PATTERN.test(id);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

export class SessionStore {
  private records = new Map<string, FileRecord>();
  private byId = new Map<string, FileRecord>();
  private lastScan = 0;
  private scanning: Promise<ScanResult> | null = null;
  private lastResult: ScanResult | null = null;
  private parsed = new Map<string, { key: string; session: ParsedSession }>();

  constructor(private readonly root: string) {}

  async scan(force = false): Promise<ScanResult> {
    if (!force && this.lastResult && Date.now() - this.lastScan < RESCAN_MS) return this.lastResult;
    this.scanning ??= this.doScan().finally(() => {
      this.scanning = null;
    });
    return this.scanning;
  }

  private async listFiles(): Promise<string[]> {
    const rootReal = await realpath(this.root);
    const files: string[] = [];
    for (const dir of await readdir(rootReal, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const dirPath = path.join(rootReal, dir.name);
      let children;
      try {
        children = await readdir(dirPath, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const f of children) {
        if (f.isFile() && f.name.endsWith(".jsonl")) files.push(path.join(dirPath, f.name));
      }
    }
    return files;
  }

  private async doScan(): Promise<ScanResult> {
    let files: string[];
    try {
      files = await this.listFiles();
    } catch (err) {
      const result: ScanResult = { sessions: [], invalidFiles: 0, duplicateIds: 0, error: `Cannot read sessions directory: ${(err as Error).message}` };
      this.lastResult = result;
      this.lastScan = Date.now();
      return result;
    }

    const next = new Map<string, FileRecord>();
    await mapLimit(files, 8, async (file) => {
      let st;
      try {
        st = await stat(file);
      } catch {
        return;
      }
      const cached = this.records.get(file);
      if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
        next.set(file, cached);
        return;
      }
      const record: FileRecord = { file, mtimeMs: st.mtimeMs, size: st.size, summary: null };
      try {
        const session = parseSession(await readFile(file, "utf8"));
        record.summary = summarize(session, st.mtime.toISOString());
      } catch (err) {
        record.error = err instanceof SessionParseError ? err.message : `read failed: ${(err as Error).message}`;
      }
      next.set(file, record);
    });

    // One file per session id; if a copy exists, keep the most recently updated.
    const byId = new Map<string, FileRecord>();
    let duplicateIds = 0;
    for (const record of next.values()) {
      const s = record.summary;
      if (!s || !isValidSessionId(s.id)) continue;
      const existing = byId.get(s.id);
      if (existing) {
        duplicateIds++;
        if (existing.summary!.updatedAt >= s.updatedAt) continue;
      }
      byId.set(s.id, record);
    }

    this.records = next;
    this.byId = byId;
    const sessions = [...byId.values()].map((r) => r.summary!).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const invalidFiles = [...next.values()].filter((r) => !r.summary).length;
    this.lastResult = { sessions, invalidFiles, duplicateIds };
    this.lastScan = Date.now();
    return this.lastResult;
  }

  private async load(id: string): Promise<{ session: ParsedSession; record: FileRecord } | null> {
    if (!isValidSessionId(id)) return null;
    await this.scan();
    let record = this.byId.get(id);
    if (!record) {
      await this.scan(true);
      record = this.byId.get(id);
      if (!record) return null;
    }
    const st = await stat(record.file);
    const key = `${st.mtimeMs}:${st.size}`;
    const hit = this.parsed.get(id);
    if (hit && hit.key === key) {
      // refresh LRU position
      this.parsed.delete(id);
      this.parsed.set(id, hit);
      return { session: hit.session, record };
    }
    const session = parseSession(await readFile(record.file, "utf8"));
    if (session.header.id !== id) return null; // file was replaced since the scan
    this.parsed.set(id, { key, session });
    while (this.parsed.size > PARSED_CACHE) this.parsed.delete(this.parsed.keys().next().value!);
    return { session, record };
  }

  async view(id: string, leaf?: string | null, item?: string | null, progress?: Omit<ProgressView, "freshness">): Promise<SessionView | null> {
    const loaded = await this.load(id);
    if (!loaded) return null;
    return buildView(loaded.session, leaf, new Date(loaded.record.mtimeMs).toISOString(), item, progress);
  }
}
