import { useMemo, useState } from "react";
import type { DocumentListItem } from "../../core/types";
import { fileUrl } from "../api";
import { AREA_LABEL, formatBytes, formatDateTime, formatRelative, kindIcon, projectName } from "../format";

type KindFilter = "all" | "markdown" | "html" | "spreadsheet" | "pdf" | "image" | "other";
type SourceFilter = "all" | "output" | "inbox" | "unlinked";

const KIND_OPTIONS: Array<[KindFilter, string]> = [
  ["all", "全部格式"],
  ["markdown", "Markdown"],
  ["html", "HTML"],
  ["spreadsheet", "Excel / CSV"],
  ["pdf", "PDF"],
  ["image", "圖片"],
  ["other", "其他"],
];

const SOURCE_OPTIONS: Array<[SourceFilter, string]> = [
  ["all", "全部來源"],
  ["output", "產出"],
  ["inbox", "輸入"],
  ["unlinked", "未關聯"],
];

const NO_PROJECT = "__none__";

function isUnlinked(d: DocumentListItem): boolean {
  return d.area === "legacy" || d.sessionMissing;
}

export function documentHref(path: string): string {
  return `/documents/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function DocumentLibrary({ documents, error, onOpen, onOpenSession }: { documents: DocumentListItem[] | null; error: string | null; onOpen: (path: string) => void; onOpenSession: (sessionId: string, path: string) => void }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [source, setSource] = useState<SourceFilter>("all");
  const [project, setProject] = useState("all");

  const projects = useMemo(() => {
    const set = new Set<string>();
    for (const d of documents ?? []) if (d.session) set.add(d.session.cwd);
    return [...set].sort((a, b) => projectName(a).localeCompare(projectName(b)));
  }, [documents]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (documents ?? []).filter((d) => {
      if (kind !== "all" && (kind === "other" ? !["text", "other"].includes(d.kind) : d.kind !== kind)) return false;
      if (source === "unlinked" ? !isUnlinked(d) : source !== "all" && d.area !== source) return false;
      if (project === NO_PROJECT ? !!d.session : project !== "all" && d.session?.cwd !== project) return false;
      if (q && ![d.name, d.path, d.topic ?? "", d.session?.title ?? ""].some((v) => v.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [documents, query, kind, source, project]);

  return (
    <div className="library">
      <div className="library-head">
        <h1>文件庫</h1>
        <span className="muted small">{documents ? `${rows.length} / ${documents.length} 份` : "載入中…"}</span>
      </div>
      <div className="library-filters">
        <input type="search" placeholder="搜尋檔名、主題、對話標題" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜尋文件" />
        <select value={kind} onChange={(e) => setKind(e.target.value as KindFilter)} aria-label="格式">
          {KIND_OPTIONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value as SourceFilter)} aria-label="來源">
          {SOURCE_OPTIONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="專案">
          <option value="all">全部專案</option>
          {projects.map((p) => (
            <option key={p} value={p} title={p}>
              {projectName(p)}
            </option>
          ))}
          <option value={NO_PROJECT}>（未關聯）</option>
        </select>
      </div>
      {error && <div className="banner error">{error}</div>}
      <div className="library-table-wrap">
        <table className="library-table">
          <thead>
            <tr>
              <th>名稱</th>
              <th>來源對話</th>
              <th>專案</th>
              <th>類別</th>
              <th>修改</th>
              <th className="num">大小</th>
              <th aria-label="下載" />
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.path}>
                <td>
                  <a
                    className="lib-name"
                    href={documentHref(d.path)}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                      e.preventDefault();
                      onOpen(d.path);
                    }}
                    title={d.path}
                  >
                    <span>{kindIcon(d.kind)}</span> {d.name}
                  </a>
                  {d.topic && <div className="muted small">{d.topic}</div>}
                </td>
                <td>
                  {d.session ? (
                    <a
                      href={`/sessions/${encodeURIComponent(d.sessionId!)}`}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                        e.preventDefault();
                        onOpenSession(d.sessionId!, d.path);
                      }}
                      className="lib-session"
                      title={d.session.title}
                    >
                      💬 {d.session.title}
                    </a>
                  ) : d.sessionMissing ? (
                    <span className="unlinked" title={d.sessionId ?? ""}>
                      來源對話已不存在
                    </span>
                  ) : (
                    <span className="unlinked">未關聯</span>
                  )}
                </td>
                <td className="muted" title={d.session?.cwd}>
                  {d.session ? projectName(d.session.cwd) : "—"}
                </td>
                <td>
                  <span className={`area-badge area-${d.area}`}>{AREA_LABEL[d.area]}</span>
                </td>
                <td className="muted" title={formatDateTime(d.modifiedAt)}>
                  {formatRelative(d.modifiedAt)}
                </td>
                <td className="num muted">{formatBytes(d.bytes)}</td>
                <td>
                  <a className="ws-dl" href={fileUrl(d.path, true)} download title="下載" aria-label={`下載 ${d.name}`}>
                    ⤓
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {documents && rows.length === 0 && <div className="empty">沒有符合的文件</div>}
      </div>
    </div>
  );
}
