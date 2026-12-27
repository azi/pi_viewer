/**
 * Writes one document into a workspace output folder.
 *
 * - The file name is reduced to a safe base name; the extension always
 *   matches the format.
 * - Existing files are never replaced unless `overwrite` is set; otherwise
 *   "-2", "-3"… is appended.
 * - Writes go to a temp file first and are renamed into place, so a failure
 *   leaves any previous version untouched.
 */
import { randomBytes } from "node:crypto";
import { lstat, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildXlsx, type SheetInput } from "./xlsx.js";

export type DocFormat = "md" | "html" | "xlsx";

export const FORMAT_EXT: Record<DocFormat, string> = { md: "md", html: "html", xlsx: "xlsx" };
const KNOWN_EXT = /\.(md|markdown|html?|xlsx?|csv|txt)$/i;
const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const MAX_NAME_CHARS = 80;

export class DocumentError extends Error {}

export function parseFormat(value: string | undefined): DocFormat | null {
  switch ((value ?? "").trim().toLowerCase()) {
    case "md":
    case "markdown":
      return "md";
    case "html":
    case "htm":
      return "html";
    case "xlsx":
    case "excel":
    case "xls":
      return "xlsx";
    default:
      return null;
  }
}

/** Safe base name (no directories, no extension) for an output file. */
export function sanitizeBaseName(input: string): string {
  const base = path.basename(input.replace(/\\/g, "/")).replace(KNOWN_EXT, "");
  const cleaned = base
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .replace(/[\\/:*?"<>|\s]+/gu, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  const limited = Array.from(cleaned).slice(0, MAX_NAME_CHARS).join("").replace(/[-.]+$/g, "");
  return limited && /[\p{L}\p{N}]/u.test(limited) ? limited : "document";
}

async function exists(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return true;
  } catch {
    return false;
  }
}

/** Pick the target path: same name when overwriting, else first free "-N" suffix. */
export async function chooseTarget(outputDir: string, base: string, ext: string, overwrite: boolean): Promise<{ file: string; replaced: boolean }> {
  const first = path.join(outputDir, `${base}.${ext}`);
  if (!(await exists(first))) return { file: first, replaced: false };
  if (overwrite) {
    const st = await lstat(first);
    if (!st.isFile()) throw new DocumentError(`無法覆寫：${path.basename(first)} 不是一般檔案`);
    return { file: first, replaced: true };
  }
  for (let n = 2; n < 1000; n++) {
    const candidate = path.join(outputDir, `${base}-${n}.${ext}`);
    if (!(await exists(candidate))) return { file: candidate, replaced: false };
  }
  throw new DocumentError(`同名檔案過多：${base}.${ext}`);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Wrap an HTML fragment into a complete UTF-8 document. Full documents pass through. */
export function completeHtml(content: string, title: string): string {
  if (/<html[\s>]/i.test(content)) return content;
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
</head>
<body>
${content}
</body>
</html>
`;
}

export interface SaveRequest {
  outputDir: string;
  filename: string;
  format: DocFormat;
  content?: string;
  sheets?: SheetInput[];
  overwrite?: boolean;
}

export interface SaveResult {
  file: string;
  bytes: number;
  replaced: boolean;
  format: DocFormat;
}

export function renderDocument(req: Pick<SaveRequest, "format" | "content" | "sheets">, title: string): Buffer {
  if (req.format === "xlsx") {
    if (!req.sheets) throw new DocumentError("Excel 文件需要 sheets 參數（每個工作表的 name 與 rows）");
    return buildXlsx(req.sheets);
  }
  const content = req.content ?? "";
  if (!content.trim()) throw new DocumentError("content 不可為空");
  const text = req.format === "html" ? completeHtml(content, title) : content.endsWith("\n") ? content : `${content}\n`;
  const buf = Buffer.from(text, "utf8");
  if (buf.length > MAX_TEXT_BYTES) throw new DocumentError(`文件過大（上限 ${MAX_TEXT_BYTES / 1024 / 1024} MB）`);
  return buf;
}

export async function saveDocument(req: SaveRequest): Promise<SaveResult> {
  const base = sanitizeBaseName(req.filename);
  const data = renderDocument(req, base);
  const { file, replaced } = await chooseTarget(req.outputDir, base, FORMAT_EXT[req.format], req.overwrite === true);
  const tmp = path.join(req.outputDir, `.${path.basename(file)}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    // "wx": never follow or clobber an existing temp path.
    await writeFile(tmp, data, { flag: "wx" });
    if (!replaced && (await exists(file))) throw new DocumentError(`檔案在寫入期間被建立：${path.basename(file)}，請重試`);
    await rename(tmp, file);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
  return { file, bytes: data.length, replaced, format: req.format };
}
