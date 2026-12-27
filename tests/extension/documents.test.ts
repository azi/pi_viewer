import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { completeHtml, DocumentError, parseFormat, sanitizeBaseName, saveDocument } from "../../extension/documents.js";
import { buildXlsx, XlsxInputError } from "../../extension/xlsx.js";

/** Read a ZIP's entries via its central directory (enough to verify our writer). */
export function unzip(buf: Buffer): Map<string, string> {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const localNameLen = buf.readUInt16LE(offset + 26);
    const localExtra = buf.readUInt16LE(offset + 28);
    const data = buf.subarray(offset + 30 + localNameLen + localExtra, offset + 30 + localNameLen + localExtra + size);
    files.set(name, (method === 8 ? inflateRawSync(data) : data).toString("utf8"));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

describe("names and formats", () => {
  it.each([
    ["redis-cluster", "redis-cluster"],
    ["Report.md", "Report"],
    ["../../etc/passwd", "passwd"],
    ["比較 表.xlsx", "比較-表"],
    ["   ", "document"],
    [".hidden", "hidden"],
    ["a:b*c?d", "a-b-c-d"],
  ])("sanitizeBaseName(%j) = %j", (input, expected) => {
    expect(sanitizeBaseName(input)).toBe(expected);
  });

  it("parses format aliases", () => {
    expect(parseFormat("Excel")).toBe("xlsx");
    expect(parseFormat("markdown")).toBe("md");
    expect(parseFormat("htm")).toBe("html");
    expect(parseFormat("pdf")).toBeNull();
  });

  it("wraps HTML fragments but keeps full documents", () => {
    const wrapped = completeHtml("<h1>Hi</h1>", "a<b");
    expect(wrapped).toMatch(/^<!doctype html>/);
    expect(wrapped).toContain('<meta charset="utf-8">');
    expect(wrapped).toContain("<title>a&lt;b</title>");
    const full = "<!doctype html><html><body>x</body></html>";
    expect(completeHtml(full, "t")).toBe(full);
  });
});

describe("saveDocument", () => {
  let out: string;
  beforeEach(() => {
    out = mkdtempSync(path.join(tmpdir(), "pv-out-"));
  });
  afterEach(() => rmSync(out, { recursive: true, force: true }));

  it("adds -2, -3 instead of overwriting", async () => {
    const a = await saveDocument({ outputDir: out, filename: "report", format: "md", content: "# A" });
    const b = await saveDocument({ outputDir: out, filename: "report.md", format: "md", content: "# B" });
    const c = await saveDocument({ outputDir: out, filename: "report", format: "md", content: "# C" });
    expect([a, b, c].map((r) => path.basename(r.file))).toEqual(["report.md", "report-2.md", "report-3.md"]);
    expect(readFileSync(a.file, "utf8")).toBe("# A\n");
  });

  it("overwrites only when asked", async () => {
    await saveDocument({ outputDir: out, filename: "report", format: "md", content: "old" });
    const r = await saveDocument({ outputDir: out, filename: "report", format: "md", content: "new", overwrite: true });
    expect(r.replaced).toBe(true);
    expect(readFileSync(r.file, "utf8")).toBe("new\n");
    expect(readdirSync(out)).toEqual(["report.md"]);
  });

  it("keeps the original and leaves no temp file when rendering fails", async () => {
    writeFileSync(path.join(out, "table.xlsx"), "ORIGINAL");
    await expect(saveDocument({ outputDir: out, filename: "table", format: "xlsx", sheets: [{ name: "bad/name", rows: [] }], overwrite: true })).rejects.toBeInstanceOf(XlsxInputError);
    await expect(saveDocument({ outputDir: out, filename: "x", format: "md", content: "  " })).rejects.toBeInstanceOf(DocumentError);
    await expect(saveDocument({ outputDir: out, filename: "x", format: "xlsx" })).rejects.toBeInstanceOf(DocumentError);
    expect(readFileSync(path.join(out, "table.xlsx"), "utf8")).toBe("ORIGINAL");
    expect(readdirSync(out)).toEqual(["table.xlsx"]);
  });

  it("forces the extension to match the format", async () => {
    const r = await saveDocument({ outputDir: out, filename: "page.md", format: "html", content: "<p>x</p>" });
    expect(path.basename(r.file)).toBe("page.html");
  });
});

describe("xlsx writer", () => {
  it("produces a valid OOXML package with typed cells", () => {
    const buf = buildXlsx([
      { name: "比較", rows: [["方案", "成本", "推薦"], ["Redis", 12.5, true], ["=HYPERLINK(\"x\")", null, false]] },
      { name: "Raw", rows: [["a & <b>"]] },
    ]);
    expect(buf.subarray(0, 4).toString("hex")).toBe("504b0304");
    const files = unzip(buf);
    expect([...files.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    expect(files.get("xl/workbook.xml")).toContain('<sheet name="比較" sheetId="1" r:id="rId1"/>');
    const s1 = files.get("xl/worksheets/sheet1.xml")!;
    expect(s1).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">方案</t></is></c>');
    expect(s1).toContain('<c r="B2"><v>12.5</v></c>');
    expect(s1).toContain('<c r="C2" t="b"><v>1</v></c>');
    // Formula-looking text stays text.
    expect(s1).toContain('t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;x&quot;)</t>');
    expect(s1).not.toContain("<f>");
    expect(s1).toContain('state="frozen"');
    expect(files.get("xl/worksheets/sheet2.xml")).toContain("a &amp; &lt;b&gt;");
  });

  it("validates sheet names", () => {
    expect(() => buildXlsx([])).toThrow(XlsxInputError);
    expect(() => buildXlsx([{ name: "x".repeat(32), rows: [] }])).toThrow(/31/);
    expect(() => buildXlsx([{ name: "A", rows: [] }, { name: "a", rows: [] }])).toThrow(/重複/);
    expect(() => buildXlsx([{ name: "a[1]", rows: [] }])).toThrow(XlsxInputError);
  });
});
