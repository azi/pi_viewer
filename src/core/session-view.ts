/**
 * Turns a parsed session into what the reader shows: a summary for the list
 * and display items for one branch.
 *
 * The reader shows full history along the branch, including entries a
 * compaction removed from the model context, with the compaction itself shown
 * as a marker in place.
 */
import {
  defaultLeafId,
  labelsByTarget,
  leafEntries,
  pathToLeaf,
  sessionName,
  type ParsedSession,
} from "./session-parse.js";
import type {
  AssistantBlock,
  BranchInfo,
  DisplayItem,
  Entry,
  ImagePart,
  SessionSummary,
  SessionView,
  ProgressView,
  ToolResultView,
} from "./types.js";

export const LIMITS = {
  toolResultChars: 30_000,
  toolArgsChars: 20_000,
  bashOutputChars: 30_000,
  inlineImageBytes: 1_500_000,
  titleChars: 120,
  maxBranches: 50,
};

type Block = Record<string, unknown>;

function asBlocks(content: unknown): Block[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (Array.isArray(content)) {
    return content.filter((b): b is Block => typeof b === "object" && b !== null);
  }
  return [];
}

export function contentText(content: unknown): string {
  return asBlocks(content)
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n\n");
}

function contentImages(content: unknown): ImagePart[] {
  return asBlocks(content)
    .filter((b) => b.type === "image" && typeof b.data === "string")
    .map((b) => {
      const data = b.data as string;
      const mimeType = typeof b.mimeType === "string" ? b.mimeType : "image/png";
      const bytes = Math.floor((data.length * 3) / 4);
      // Only raster formats are inlined; SVG could carry script.
      const inline = /^image\/(png|jpeg|gif|webp)$/.test(mimeType) && bytes <= LIMITS.inlineImageBytes;
      return { mimeType, bytes, dataUrl: inline ? `data:${mimeType};base64,${data}` : undefined };
    });
}

function truncate(text: string, max: number): { text: string; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

function firstLine(text: string, max = LIMITS.titleChars): string {
  const line = text.trim().split("\n").find((l) => l.trim()) ?? "";
  const clean = line.trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function timestampOf(entry: Entry): string | null {
  return typeof entry.timestamp === "string" ? entry.timestamp : null;
}

function messageOf(entry: Entry): Record<string, unknown> | null {
  if (entry.type !== "message") return null;
  const m = entry.message;
  return typeof m === "object" && m !== null ? (m as Record<string, unknown>) : null;
}

function firstUserText(session: ParsedSession): string | null {
  for (const e of session.entries) {
    const m = messageOf(e);
    if (m?.role === "user") {
      const text = firstLine(contentText(m.content));
      if (text) return text;
    }
  }
  return null;
}

export function summarize(session: ParsedSession, fallbackUpdatedAt?: string): SessionSummary {
  const name = sessionName(session);
  let messageCount = 0;
  let userMessageCount = 0;
  let updatedAt: string | null = null;
  for (const e of session.entries) {
    const m = messageOf(e);
    if (m?.role === "user") userMessageCount++;
    if (m?.role === "user" || m?.role === "assistant") messageCount++;
    const ts = timestampOf(e);
    if (ts && (!updatedAt || ts > updatedAt)) updatedAt = ts;
  }
  return {
    id: session.header.id,
    name,
    title: name ?? firstUserText(session) ?? "(empty session)",
    cwd: session.header.cwd ?? "(unknown)",
    createdAt: session.header.timestamp ?? null,
    updatedAt: updatedAt ?? fallbackUpdatedAt ?? session.header.timestamp ?? new Date(0).toISOString(),
    messageCount,
    userMessageCount,
    branchCount: Math.max(1, leafEntries(session).length),
  };
}

/** Compact labels for messages sent by the pi_viewer extension (/doc, /inbox). */
function extensionSummary(customType: string, details: unknown): string | undefined {
  if (customType !== "pi-viewer:doc" && customType !== "pi-viewer:inbox") return undefined;
  const d = (typeof details === "object" && details !== null ? details : {}) as Record<string, unknown>;
  const parts = [customType === "pi-viewer:doc" ? "📄 /doc" : "📥 /inbox"];
  for (const key of ["format", "file", "request"]) {
    if (typeof d[key] === "string" && d[key]) parts.push(d[key] as string);
  }
  return parts.join(" · ");
}

function toolResultView(m: Record<string, unknown>): ToolResultView {
  const { text, truncated } = truncate(contentText(m.content), LIMITS.toolResultChars);
  return { text, truncated, isError: m.isError === true, images: contentImages(m.content) };
}

function prettyArgs(args: unknown): { args: string; argsTruncated: boolean } {
  let text: string;
  try {
    text = typeof args === "string" ? args : JSON.stringify(args ?? {}, null, 2);
  } catch {
    text = String(args);
  }
  const t = truncate(text, LIMITS.toolArgsChars);
  return { args: t.text, argsTruncated: t.truncated };
}

/** Convert a root-to-leaf path into display items. */
export function buildItems(session: ParsedSession, path: Entry[], target?: SessionView["target"]): DisplayItem[] {
  const labels = labelsByTarget(session);
  const items: DisplayItem[] = [];
  let turn: Extract<DisplayItem, { kind: "assistant" }> | null = null;

  const push = (item: DisplayItem, sourceIds: string[]) => {
    const found = sourceIds.map((id) => labels.get(id)).filter((l): l is string => !!l);
    if (found.length) item.labels = [...(item.labels ?? []), ...found];
    if (target && sourceIds.includes(target.entryId)) target.itemId = item.id;
    items.push(item);
  };
  const addLabel = (item: DisplayItem, entryId: string) => {
    const label = labels.get(entryId);
    if (label) item.labels = [...(item.labels ?? []), label];
  };

  for (const entry of path) {
    const ts = timestampOf(entry);
    const m = messageOf(entry);

    if (m) {
      const role = m.role;
      if (role === "assistant") {
        if (!turn) {
          turn = { kind: "assistant", id: entry.id, timestamp: ts, model: null, blocks: [] };
          push(turn, [entry.id]);
        } else {
          addLabel(turn, entry.id);
          if (target?.entryId === entry.id) target.itemId = turn.id;
        }
        if (typeof m.model === "string") turn.model = m.model;
        for (const b of asBlocks(m.content)) {
          if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
            turn.blocks.push({ type: "text", text: b.text });
          } else if (b.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim()) {
            turn.blocks.push({ type: "thinking", text: b.thinking });
          } else if (b.type === "toolCall") {
            turn.blocks.push({
              type: "toolCall",
              callId: typeof b.id === "string" ? b.id : "",
              name: typeof b.name === "string" ? b.name : "tool",
              ...prettyArgs(b.arguments),
            });
          }
        }
        if (m.stopReason === "error" || m.stopReason === "aborted") {
          turn.stopReason = m.stopReason;
          if (typeof m.errorMessage === "string") turn.errorMessage = m.errorMessage;
        }
        continue;
      }
      if (role === "toolResult") {
        if (target?.entryId === entry.id && turn) target.itemId = turn.id;
        const result = toolResultView(m);
        const call = turn?.blocks.find(
          (b): b is Extract<AssistantBlock, { type: "toolCall" }> =>
            b.type === "toolCall" && !b.result && b.callId === m.toolCallId,
        );
        if (call) {
          call.result = result;
        } else {
          // Orphan result (e.g. its call was before a compaction boundary).
          if (!turn) {
            turn = { kind: "assistant", id: entry.id, timestamp: ts, model: null, blocks: [] };
            push(turn, [entry.id]);
          }
          turn.blocks.push({
            type: "toolCall",
            callId: typeof m.toolCallId === "string" ? m.toolCallId : "",
            name: typeof m.toolName === "string" ? m.toolName : "tool",
            args: "",
            argsTruncated: false,
            result,
          });
        }
        continue;
      }

      // Hidden: the system prompt snapshot.
      if (role === "system") continue;

      turn = null;
      if (role === "user") {
        push({ kind: "user", id: entry.id, timestamp: ts, text: contentText(m.content), images: contentImages(m.content) }, [entry.id]);
      } else if (role === "bashExecution") {
        const out = truncate(typeof m.output === "string" ? m.output : "", LIMITS.bashOutputChars);
        push(
          {
            kind: "bash",
            id: entry.id,
            timestamp: ts,
            command: typeof m.command === "string" ? m.command : "",
            output: out.text,
            truncated: out.truncated || m.truncated === true,
            exitCode: typeof m.exitCode === "number" ? m.exitCode : null,
          },
          [entry.id],
        );
      } else if (role === "custom" || role === "hookMessage") {
        if (m.display === false) continue;
        push({ kind: "custom", id: entry.id, timestamp: ts, customType: String(m.customType ?? "custom"), text: contentText(m.content) }, [entry.id]);
      } else {
        const text = contentText(m.content);
        if (text) push({ kind: "custom", id: entry.id, timestamp: ts, customType: String(role), text }, [entry.id]);
      }
      continue;
    }

    switch (entry.type) {
      case "custom_message":
        if (entry.display === false) break;
        turn = null;
        push(
          {
            kind: "custom",
            id: entry.id,
            timestamp: ts,
            customType: String(entry.customType ?? "custom"),
            text: contentText(entry.content),
            summary: extensionSummary(String(entry.customType ?? ""), entry.details),
          },
          [entry.id],
        );
        break;
      case "compaction":
        turn = null;
        push(
          {
            kind: "compaction",
            id: entry.id,
            timestamp: ts,
            summary: typeof entry.summary === "string" ? entry.summary : "",
            tokensBefore: typeof entry.tokensBefore === "number" ? entry.tokensBefore : null,
          },
          [entry.id],
        );
        break;
      case "branch_summary":
        turn = null;
        push({ kind: "branchSummary", id: entry.id, timestamp: ts, summary: typeof entry.summary === "string" ? entry.summary : "" }, [entry.id]);
        break;
      default:
        // session_info, label, model_change, thinking_level_change,
        // context_edit, custom, usage and unknown types are not shown inline.
        break;
    }
  }
  return items;
}

function branchInfo(session: ParsedSession, leaf: Entry, latestId: string | null): BranchInfo {
  let preview = "";
  for (const e of pathToLeaf(session, leaf.id).reverse()) {
    const m = messageOf(e);
    if (m?.role === "user") {
      preview = firstLine(contentText(m.content), 80);
      if (preview) break;
    }
  }
  return { leafId: leaf.id, timestamp: timestampOf(leaf), preview: preview || "(no user message)", isLatest: leaf.id === latestId };
}

function progressAge(session: ParsedSession, path: Entry[], source: Pick<ProgressView, "branch" | "entryId">): ProgressView["freshness"] {
  if (!session.byId.has(source.branch) || !session.byId.has(source.entryId)) return "unknown";
  const i = path.findIndex(e => e.id === source.branch);
  if (i < 0) return "other-branch";
  if (!path.slice(0, i + 1).some(e => e.id === source.entryId)) return "unknown";
  return path.slice(i + 1).filter(e => messageOf(e)?.role === "user").length;
}

// Follow parent links once per entry, even with many branches or damaged cycles.
function newestContainingLeaf(session: ParsedSession, id: string): string | null {
  if (!session.byId.has(id)) return null;
  const seen = new Set<string>();
  for (const leaf of leafEntries(session)) {
    let entry: Entry | undefined = leaf;
    while (entry && !seen.has(entry.id)) {
      if (entry.id === id) return leaf.id;
      seen.add(entry.id);
      entry = entry.parentId ? session.byId.get(entry.parentId) : undefined;
    }
  }
  return null;
}

export function buildView(session: ParsedSession, requestedLeaf?: string | null, fallbackUpdatedAt?: string, item?: string | null, progress?: Omit<ProgressView, "freshness">): SessionView {
  const latest = defaultLeafId(session);
  const preferred = requestedLeaf && session.byId.has(requestedLeaf) ? requestedLeaf : latest;
  let leafId = preferred;
  let path = pathToLeaf(session, preferred);
  if (item && !path.some((e) => e.id === item)) {
    leafId = newestContainingLeaf(session, item) ?? preferred;
    path = pathToLeaf(session, leafId);
  }
  const target = item ? { entryId: item, itemId: null, switchedBranch: leafId !== preferred } : undefined;
  const leaves = leafEntries(session).slice(0, LIMITS.maxBranches);
  if (leafId && !leaves.some((l) => l.id === leafId)) {
    const requested = session.byId.get(leafId);
    if (requested) leaves.push(requested);
  }
  return {
    summary: summarize(session, fallbackUpdatedAt),
    progress: progress && { ...progress, freshness: progressAge(session, path, progress) },
    leafId,
    branches: leaves.map((l) => branchInfo(session, l, latest)),
    items: buildItems(session, path, target),
    target,
    warnings: session.warnings,
  };
}
