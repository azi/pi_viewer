/**
 * Shapes shared by the server and the web client.
 *
 * Raw Pi entries are parsed loosely (see session-parse.ts); everything the
 * browser receives is one of the display types below.
 */

/** One line of a Pi session JSONL file after parsing, before normalization. */
export interface RawEntry {
  type: string;
  id?: string;
  parentId?: string | null;
  timestamp?: string;
  [key: string]: unknown;
}

/** A raw entry after in-memory normalization: every entry has an id. */
export interface Entry extends RawEntry {
  id: string;
  parentId: string | null;
  /** Position in the file (0-based, header excluded). */
  index: number;
}

export interface SessionHeader {
  id: string;
  version: number;
  timestamp?: string;
  cwd?: string;
  parentSession?: string;
}

export interface ParseWarnings {
  /** Malformed lines skipped in the middle of the file. */
  skippedLines: number;
  /** The file ended with a partial line (Pi still writing); it was ignored. */
  unterminatedTail: boolean;
}

export interface ProgressLabel {
  state: string;
  milestone: string;
  updated: string;
}

export interface ProgressSnapshot extends ProgressLabel {
  entryId: string;
  branch: string;
  body: string;
}

export interface ProgressView extends ProgressSnapshot {
  log: string | null;
  freshness: number | "other-branch" | "unknown";
}

export interface SessionSummary {
  progress?: ProgressLabel;
  id: string;
  /** Name set with /name; null when never set or cleared. */
  name: string | null;
  /** Display title: name, else first user message, else a placeholder. */
  title: string;
  cwd: string;
  createdAt: string | null;
  updatedAt: string;
  /** Count of user + assistant messages in the whole file (all branches). */
  messageCount: number;
  userMessageCount: number;
  branchCount: number;
}

export interface ImagePart {
  mimeType: string;
  /** data: URL, omitted when the image is too large to inline. */
  dataUrl?: string;
  bytes: number;
}

export interface ToolResultView {
  text: string;
  truncated: boolean;
  isError: boolean;
  images: ImagePart[];
}

export type AssistantBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | {
      type: "toolCall";
      callId: string;
      name: string;
      /** Pretty-printed JSON arguments (possibly truncated). */
      args: string;
      argsTruncated: boolean;
      result?: ToolResultView;
    };

interface ItemBase {
  /** Entry id of the first source entry. Used as DOM anchor. */
  id: string;
  timestamp: string | null;
  labels?: string[];
}

export type DisplayItem =
  | (ItemBase & { kind: "user"; text: string; images: ImagePart[] })
  | (ItemBase & {
      kind: "assistant";
      model: string | null;
      blocks: AssistantBlock[];
      /** Set when the turn ended in error/abort. */
      stopReason?: string;
      errorMessage?: string;
    })
  | (ItemBase & {
      kind: "bash";
      command: string;
      output: string;
      truncated: boolean;
      exitCode: number | null;
    })
  | (ItemBase & {
      kind: "custom";
      customType: string;
      text: string;
      /** One-line label for known extension messages (e.g. "/doc · xlsx · 比較表"); text is then collapsed. */
      summary?: string;
    })
  | (ItemBase & { kind: "compaction"; summary: string; tokensBefore: number | null })
  | (ItemBase & { kind: "branchSummary"; summary: string })
  | (ItemBase & { kind: "event"; text: string });

export interface BranchInfo {
  leafId: string;
  timestamp: string | null;
  /** Last user message on the branch, for the branch picker. */
  preview: string;
  /** True for the leaf Pi would resume (last entry in the file). */
  isLatest: boolean;
}

export interface SessionView {
  progress?: ProgressView;
  summary: SessionSummary;
  leafId: string | null;
  branches: BranchInfo[];
  /** Original entry may be folded into a single assistant turn. */
  target?: { entryId: string; itemId: string | null; switchedBranch: boolean };
  items: DisplayItem[];
  warnings: ParseWarnings;
}

// ---------- Documents (Phase 3) ----------

export type DocKind = "markdown" | "html" | "spreadsheet" | "image" | "pdf" | "text" | "other";
/** Session workspace area, or "legacy" for files outside sessions/. */
export type DocArea = "inbox" | "output" | "progress" | "legacy";

export interface DocumentInfo {
  /** Path relative to the study root, "/"-separated. Also the document's id. */
  path: string;
  /** Display name: path relative to its area folder (e.g. "assets/x.png"). */
  name: string;
  kind: DocKind;
  area: DocArea;
  bytes: number;
  modifiedAt: string;
  /** Session that owns the workspace; null for legacy files. */
  sessionId: string | null;
  /** Workspace folder name; null for legacy files. */
  workspace: string | null;
  topic: string | null;
}

export interface DocumentListItem extends DocumentInfo {
  /** Linked session, when it still exists. */
  session: { title: string; cwd: string } | null;
  /** The workspace names a session id that no longer exists. */
  sessionMissing: boolean;
}

export interface DocumentList {
  documents: DocumentListItem[];
  error?: string;
}

export interface WorkspaceView {
  workspace: { name: string; date: string; topic: string } | null;
  /** Other folders claiming the same session id (should not happen; shown as a warning). */
  conflicts: string[];
  inbox: DocumentInfo[];
  output: DocumentInfo[];
  progress: DocumentInfo[];
}
