import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DocumentInfo } from "../../core/types";
import { fetchText, fileUrl } from "../api";
import { AREA_LABEL, dirOf, formatBytes, formatDateTime, kindIcon } from "../format";
import { CopyButton, Markdown } from "./Markdown";

interface Heading {
  id: string;
  text: string;
  level: number;
}

/** Give rendered headings stable ids and return them for the table of contents. */
function collectHeadings(root: HTMLElement): Heading[] {
  const used = new Map<string, number>();
  return [...root.querySelectorAll<HTMLElement>("h1, h2, h3, h4")].map((el) => {
    const text = el.textContent?.trim() ?? "";
    const base = `h-${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "section"}`;
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    el.id = n ? `${base}-${n}` : base;
    return { id: el.id, text, level: Number(el.tagName[1]) };
  });
}

const PREVIEWABLE = new Set(["markdown", "html", "image", "text"]);
const HAS_SOURCE = new Set(["markdown", "html"]);

function DownloadCard({ doc }: { doc: DocumentInfo }) {
  const label = doc.kind === "spreadsheet" ? "Excel / CSV 檔案" : doc.kind === "pdf" ? "PDF 檔案" : "這種格式";
  return (
    <div className="download-card">
      <div className="download-icon">{kindIcon(doc.kind)}</div>
      <div>{label}不提供線上預覽，請下載後開啟。</div>
      <a className="primary-btn" href={fileUrl(doc.path, true)} download>
        下載 {doc.name.split("/").pop()}（{formatBytes(doc.bytes)}）
      </a>
    </div>
  );
}

export function DocumentViewer({ doc, actions, refreshKey }: { doc: DocumentInfo; actions?: ReactNode; refreshKey?: unknown }) {
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const mdRef = useRef<HTMLDivElement>(null);

  const needsText = doc.kind === "text" || (doc.kind === "markdown") || (doc.kind === "html" && mode === "source");

  useEffect(() => {
    setMode("preview");
    bodyRef.current?.scrollTo({ top: 0 });
  }, [doc.path]);

  useEffect(() => {
    if (!needsText) return;
    let cancelled = false;
    setError(null);
    fetchText(doc.path).then(
      (t) => !cancelled && setText(t),
      (e: Error) => !cancelled && setError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [doc.path, doc.modifiedAt, needsText, refreshKey]);

  useEffect(() => {
    setText(null);
    setHeadings([]);
  }, [doc.path]);

  useEffect(() => {
    if (doc.kind === "markdown" && mode === "preview" && text !== null && mdRef.current) setHeadings(collectHeadings(mdRef.current));
    else setHeadings([]);
  }, [doc.kind, mode, text]);

  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ block: "start" });

  let body: ReactNode;
  if (!PREVIEWABLE.has(doc.kind)) body = <DownloadCard doc={doc} />;
  else if (error) body = <div className="banner error">無法讀取：{error}</div>;
  else if (mode === "source" || doc.kind === "text") body = text === null ? <div className="empty">載入中…</div> : <pre className="doc-source">{text}</pre>;
  else if (doc.kind === "markdown")
    body =
      text === null ? (
        <div className="empty">載入中…</div>
      ) : (
        <div className="doc-md-layout">
          <div ref={mdRef} className="doc-md">
            <Markdown text={text} baseDir={doc.area === "progress" ? undefined : dirOf(doc.path)} />
          </div>
          {headings.length > 1 && (
            <nav className="doc-toc" aria-label="文件目錄">
              <div className="panel-title">目錄</div>
              {headings.map((h) => (
                <button key={h.id} type="button" className={`toc-l${h.level}`} onClick={() => jump(h.id)} title={h.text}>
                  {h.text}
                </button>
              ))}
            </nav>
          )}
        </div>
      );
  else if (doc.kind === "html")
    body = (
      // Empty sandbox: no scripts, no same-origin access, no forms, no popups.
      // The server adds a matching CSP sandbox, so this holds even outside the iframe.
      <iframe key={`${doc.path}:${doc.modifiedAt}`} className="doc-frame" sandbox="" src={fileUrl(doc.path)} referrerPolicy="no-referrer" title={doc.name} />
    );
  else body = <img className="doc-image" src={fileUrl(doc.path)} alt={doc.name} />;

  return (
    <section className="doc-viewer">
      <header className="doc-head">
        <div className="doc-title-row">
          <span className="doc-icon">{kindIcon(doc.kind)}</span>
          <h2 className="doc-title" title={doc.path}>
            {doc.name}
          </h2>
          {actions}
        </div>
        <div className="doc-meta muted small">
          <span className={`area-badge area-${doc.area}`}>{AREA_LABEL[doc.area]}</span>
          <span>{formatBytes(doc.bytes)}</span>
          <span>修改 {formatDateTime(doc.modifiedAt)}</span>
          <span className="spacer" />
          {headings.length > 1 && (
            <select className="toc-select" value="" onChange={(e) => e.target.value && jump(e.target.value)} aria-label="跳至章節">
              <option value="">跳至章節…</option>
              {headings.map((h) => (
                <option key={h.id} value={h.id}>
                  {"　".repeat(h.level - 1)}
                  {h.text}
                </option>
              ))}
            </select>
          )}
          {HAS_SOURCE.has(doc.kind) && (
            <div className="seg" role="group" aria-label="檢視模式">
              <button type="button" className={mode === "preview" ? "on" : ""} onClick={() => setMode("preview")}>
                預覽
              </button>
              <button type="button" className={mode === "source" ? "on" : ""} onClick={() => setMode("source")}>
                原始碼
              </button>
            </div>
          )}
          {text !== null && needsText && <CopyButton text={text} label="複製全文" />}
          <a className="text-btn" href={fileUrl(doc.path, true)} download>
            下載
          </a>
        </div>
      </header>
      <div className="doc-body" ref={bodyRef}>
        {body}
      </div>
    </section>
  );
}
