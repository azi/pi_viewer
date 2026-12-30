/**
 * Indexes documents under STUDY_DIR (read-only).
 *
 * - sessions/<date>_<topic>_<id>/{inbox,output}/…  every file, linked to the session id
 * - everything else ("legacy")                      shallow scan, noise folders skipped
 *
 * Only indexed files can be served. Symlinks are never followed, and every
 * served path is re-checked against the real study root at read time.
 */
import { lstat, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { INBOX_SUBDIR, OUTPUT_SUBDIR, parseWorkspaceDirName, SESSIONS_SUBDIR } from "../core/workspace-name.js";
import { readStatus, readLog } from "./progress.js";
import type { DocArea, DocKind, DocumentInfo, ProgressSnapshot, WorkspaceView } from "../core/types.js";

const RESCAN_MS = 1500;
const MAX_FILES = 5000;
const WORKSPACE_DEPTH = 3; // inbox/a.md, inbox/sub/a.md, inbox/sub/sub/a.md
const LEGACY_DEPTH = 3; // root file, dir/file, dir/dir/file
const SKIP_DIRS = new Set(["node_modules", "__pycache__", "venv", "site-packages", "dist", "build", "target", "vendor"]);

const KIND_BY_EXT: Record<string, DocKind> = {
  md: "markdown",
  markdown: "markdown",
  html: "html",
  htm: "html",
  xlsx: "spreadsheet",
  xls: "spreadsheet",
  csv: "spreadsheet",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  pdf: "pdf",
  txt: "text",
  log: "text",
  json: "text",
};

/** Kinds listed in the library for legacy files (images/text stay reachable as assets). */
export const LEGACY_LISTED: ReadonlySet<DocKind> = new Set(["markdown", "html", "spreadsheet", "pdf"]);

export function kindOf(file: string): DocKind {
  return KIND_BY_EXT[path.extname(file).slice(1).toLowerCase()] ?? "other";
}

function skipDir(name: string): boolean {
  return name.startsWith(".") || SKIP_DIRS.has(name) || name.endsWith(".dist-info") || name.endsWith(".egg-info");
}

interface Index {
  progress: Map<string, { name: string; snapshot: ProgressSnapshot }>;
  byPath: Map<string, DocumentInfo>;
  error?: string;
}

export class DocumentStore {
  private index: Index = { byPath: new Map(), progress: new Map() };
  private lastScan = 0;
  private scanning: Promise<Index> | null = null;
  private rootReal: string | null = null;

  constructor(private readonly root: string) {}

  async scan(force = false): Promise<Index> {
    if (!force && this.lastScan && Date.now() - this.lastScan < RESCAN_MS) return this.index;
    this.scanning ??= this.doScan().finally(() => {
      this.scanning = null;
    });
    return this.scanning;
  }

  private async doScan(): Promise<Index> {
    const byPath = new Map<string, DocumentInfo>();
    const progress: Index["progress"] = new Map();
    const seen = new Set<string>();
    let error: string | undefined;
    try {
      const root = await realpath(this.root);
      this.rootReal = root;

      const add = async (abs: string, info: Omit<DocumentInfo, "path" | "bytes" | "modifiedAt" | "kind">) => {
        if (byPath.size >= MAX_FILES) return;
        const st = await lstat(abs);
        if (!st.isFile()) return;
        const rel = path.relative(root, abs).split(path.sep).join("/");
        byPath.set(rel, { ...info, path: rel, kind: kindOf(abs), bytes: st.size, modifiedAt: st.mtime.toISOString() });
      };

      /** Walk regular files (no symlinks, no dot entries) up to `depth` levels. */
      const walk = async (dir: string, depth: number, visit: (abs: string, relToBase: string) => Promise<void>, base = dir, skipTop?: string) => {
        let entries;
        try {
          entries = await readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const e of entries) {
          if (byPath.size >= MAX_FILES) return;
          if (e.name.startsWith(".")) continue;
          const abs = path.join(dir, e.name);
          if (e.isFile()) await visit(abs, path.relative(base, abs).split(path.sep).join("/"));
          else if (e.isDirectory() && depth > 1 && !(dir === base && e.name === skipTop) && !skipDir(e.name)) {
            await walk(abs, depth - 1, visit, base);
          }
        }
      };

      // Session workspaces.
      const sessionsDir = path.join(root, SESSIONS_SUBDIR);
      let workspaces: import("node:fs").Dirent[] = [];
      try {
        workspaces = await readdir(sessionsDir, { withFileTypes: true });
      } catch {
        // no workspaces yet
      }
      for (const ws of workspaces) {
        if (!ws.isDirectory()) continue;
        const parsed = parseWorkspaceDirName(ws.name);
        if (!parsed) continue;
        const id = parsed.sessionId;
        if (seen.has(id)) progress.delete(id); // ambiguous workspace
        else {
          seen.add(id);
          const snapshot = await readStatus(root, ws.name, id);
          if (snapshot) progress.set(id, { name: ws.name, snapshot });
        }
        for (const area of [INBOX_SUBDIR, OUTPUT_SUBDIR] as const) {
          await walk(path.join(sessionsDir, ws.name, area), WORKSPACE_DEPTH, (abs, name) =>
            add(abs, { name, area: area as DocArea, sessionId: parsed.sessionId, workspace: ws.name, topic: parsed.topic }),
          );
        }
      }

      // Only expose the two public Markdown files of an unambiguous, tracked
      // workspace. Never walk progress/ (it also contains recovery data).
      for (const [sessionId, { name: workspace }] of progress) {
        const dir = path.join(sessionsDir, workspace, "progress");
        for (const name of ["status.md", "devlog.md"]) {
          const file = path.join(dir, name);
          try {
            if (await realpath(file) !== file) continue;
            await add(file, { name, area: "progress", sessionId, workspace, topic: parseWorkspaceDirName(workspace)!.topic });
          } catch {
            // An unavailable file should not prevent indexing other workspaces.
          }
        }
      }

      // Legacy files outside sessions/.
      await walk(root, LEGACY_DEPTH, (abs, name) => add(abs, { name, area: "legacy", sessionId: null, workspace: null, topic: null }), root, SESSIONS_SUBDIR);
    } catch (err) {
      error = `Cannot read study directory: ${(err as Error).message}`;
    }
    this.index = { byPath, error, progress };
    this.lastScan = Date.now();
    return this.index;
  }

  async list(): Promise<{ documents: DocumentInfo[]; error?: string }> {
    const index = await this.scan();
    return { documents: [...index.byPath.values()].filter(d => d.area !== "progress"), error: index.error };
  }

  async progress(id: string) {
    const found = (await this.scan()).progress.get(id);
    if (!found || !this.rootReal) return undefined;
    return { ...found.snapshot, log: await readLog(this.rootReal, found.name) };
  }

  async workspace(sessionId: string): Promise<WorkspaceView> {
    const index = await this.scan();
    const docs = [...index.byPath.values()].filter((d) => d.sessionId === sessionId);
    const names = [...new Set(docs.map((d) => d.workspace!))].sort();
    // A workspace with empty inbox/output has no indexed files; look for the folder itself.
    if (!names.length && this.rootReal) {
      try {
        for (const e of await readdir(path.join(this.rootReal, SESSIONS_SUBDIR), { withFileTypes: true })) {
          if (e.isDirectory() && parseWorkspaceDirName(e.name)?.sessionId === sessionId) names.push(e.name);
        }
        names.sort();
      } catch {
        // none
      }
    }
    if (!names.length) return { workspace: null, conflicts: [], inbox: [], output: [], progress: [] };
    const [name, ...conflicts] = names;
    const parsed = parseWorkspaceDirName(name)!;
    const mine = docs.filter((d) => d.workspace === name).sort((a, b) => a.name.localeCompare(b.name));
    return {
      workspace: { name, date: parsed.date, topic: parsed.topic },
      conflicts,
      inbox: mine.filter((d) => d.area === "inbox"),
      output: mine.filter((d) => d.area === "output"),
      progress: docs.filter(d => d.area === "progress" && d.workspace === name),
    };
  }

  /** Resolve an indexed document to a safe absolute path, or null. */
  async resolve(relPath: string): Promise<{ abs: string; info: DocumentInfo } | null> {
    let info = (await this.scan()).byPath.get(relPath);
    if (!info) info = (await this.scan(true)).byPath.get(relPath);
    if (!info || !this.rootReal) return null;
    const abs = path.join(this.rootReal, ...relPath.split("/"));
    try {
      const st = await lstat(abs);
      if (!st.isFile()) return null;
      const real = await realpath(abs);
      if (!real.startsWith(this.rootReal + path.sep) || (info.area === "progress" && real !== abs)) return null;
      return { abs: real, info };
    } catch {
      return null;
    }
  }
}
