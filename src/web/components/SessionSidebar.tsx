import { useEffect, useMemo, useState } from "react";
import type { SessionSummary } from "../../core/types";
import { formatDateTime, formatRelative, projectName } from "../format";
import { buildSidebarGroups, SHORT_MAX_USER_MESSAGES } from "../session-groups";

const SHOW_SHORT_KEY = "pi-viewer-show-short";
const COLLAPSED_KEY = "pi-viewer-collapsed";

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage disabled
  }
}

export function SessionSidebar({
  sessions,
  documentCounts,
  selectedId,
  onSelect,
}: {
  sessions: SessionSummary[];
  /** Workspace file count per session id. */
  documentCounts: Record<string, number>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const [showShort, setShowShort] = useState<boolean>(() => load(SHOW_SHORT_KEY, false));
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(load<string[]>(COLLAPSED_KEY, [])));

  useEffect(() => save(SHOW_SHORT_KEY, showShort), [showShort]);
  useEffect(() => save(COLLAPSED_KEY, [...collapsed]), [collapsed]);

  const { groups, shortTotal } = useMemo(() => buildSidebarGroups(sessions, documentCounts, { query: filter, showShort, selectedId }), [sessions, documentCounts, filter, showShort, selectedId]);

  const filtering = filter.trim() !== "";
  // Reflect the real state of the folders on screen; neither is lit when mixed.
  const allExpanded = groups.length > 0 && groups.every((g) => !collapsed.has(g.cwd));
  const allCollapsed = groups.length > 0 && groups.every((g) => collapsed.has(g.cwd));
  const toggle = (cwd: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(cwd)) next.delete(cwd);
      else next.add(cwd);
      return next;
    });
  const setAll = (collapse: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      for (const g of groups) {
        if (collapse) next.add(g.cwd);
        else next.delete(g.cwd);
      }
      return next;
    });

  return (
    <aside className="sidebar">
      <div className="sidebar-search">
        <input type="search" placeholder="篩選對話（名稱、首句、路徑）" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="篩選對話" />
        <div className="sidebar-controls">
          <label className="toggle" title={`訊息 ≤ ${SHORT_MAX_USER_MESSAGES} 則、未命名、未追蹤進度、沒有產出文件的對話。用 /name 命名就會一直顯示。`}>
            <input type="checkbox" checked={showShort} onChange={(e) => setShowShort(e.target.checked)} />
            顯示簡短對話（{shortTotal}）
          </label>
          <div className="seg" role="group" aria-label="資料夾" title={filtering ? "篩選時資料夾會全部展開" : undefined}>
            <button type="button" className={!filtering && allExpanded ? "on" : ""} aria-pressed={!filtering && allExpanded} disabled={filtering || groups.length === 0} onClick={() => setAll(false)}>
              全部展開
            </button>
            <button type="button" className={!filtering && allCollapsed ? "on" : ""} aria-pressed={!filtering && allCollapsed} disabled={filtering || groups.length === 0} onClick={() => setAll(true)}>
              全部收合
            </button>
          </div>
        </div>
      </div>
      <nav className="session-groups">
        {groups.length === 0 && <div className="empty small">{sessions.length ? "沒有符合的對話" : "尚無對話"}</div>}
        {groups.map((g) => {
          const isCollapsed = !filtering && collapsed.has(g.cwd);
          return (
            <div key={g.cwd} className="group">
              <button type="button" className="group-head" onClick={() => toggle(g.cwd)} title={g.cwd} aria-expanded={!isCollapsed}>
                <span className="chevron" aria-hidden>
                  {isCollapsed ? "▸" : "▾"}
                </span>
                <span className="group-name">{projectName(g.cwd)}</span>
                <span className="count" title={g.hiddenCount ? `另有 ${g.hiddenCount} 個簡短對話已收起` : undefined}>
                  {g.items.length}
                  {g.hiddenCount ? ` (+${g.hiddenCount})` : ""}
                </span>
              </button>
              {!isCollapsed && (
                <ul>
                  {g.items.map(({ session: s, short }) => (
                    <li key={s.id}>
                      <a
                        href={`/sessions/${encodeURIComponent(s.id)}`}
                        className={`session-link ${s.id === selectedId ? "selected" : ""} ${short ? "short" : ""}`}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault();
                          onSelect(s.id);
                        }}
                        title={`${s.title}\n建立：${formatDateTime(s.createdAt)}\n更新：${formatDateTime(s.updatedAt)}${short ? "\n（簡短對話）" : ""}`}
                      >
                        <span className={`session-title ${s.name ? "named" : ""}`}>{s.title}</span>
                        <span className="session-meta">
                          {formatRelative(s.updatedAt)} · {s.messageCount} 則{s.branchCount > 1 ? ` · ${s.branchCount} 分支` : ""}
                          {documentCounts[s.id] ? <span className="doc-count" title="工作目錄檔案數">📄 {documentCounts[s.id]}</span> : null}
                        </span>
                        {s.progress && <span className="progress-label">{s.progress.state} · {s.progress.milestone}</span>}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
