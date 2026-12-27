import { useMemo, useState } from "react";
import type { SessionSummary } from "../../core/types";
import { formatDateTime, formatRelative, projectName } from "../format";

interface Group {
  cwd: string;
  sessions: SessionSummary[];
  updatedAt: string;
}

function matches(s: SessionSummary, q: string): boolean {
  return [s.title, s.name ?? "", s.cwd, s.id].some((v) => v.toLowerCase().includes(q));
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
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const groups = useMemo<Group[]>(() => {
    const q = filter.trim().toLowerCase();
    const map = new Map<string, Group>();
    for (const s of sessions) {
      if (q && !matches(s, q)) continue;
      const g = map.get(s.cwd) ?? { cwd: s.cwd, sessions: [], updatedAt: s.updatedAt };
      g.sessions.push(s);
      if (s.updatedAt > g.updatedAt) g.updatedAt = s.updatedAt;
      map.set(s.cwd, g);
    }
    return [...map.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [sessions, filter]);

  const filtering = filter.trim() !== "";
  const toggle = (cwd: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(cwd)) next.delete(cwd);
      else next.add(cwd);
      return next;
    });

  return (
    <aside className="sidebar">
      <div className="sidebar-search">
        <input type="search" placeholder="篩選對話（名稱、首句、路徑）" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="篩選對話" />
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
                <span className="count">{g.sessions.length}</span>
              </button>
              {!isCollapsed && (
                <ul>
                  {g.sessions.map((s) => (
                    <li key={s.id}>
                      <a
                        href={`/sessions/${encodeURIComponent(s.id)}`}
                        className={`session-link ${s.id === selectedId ? "selected" : ""}`}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault();
                          onSelect(s.id);
                        }}
                        title={`${s.title}\n建立：${formatDateTime(s.createdAt)}\n更新：${formatDateTime(s.updatedAt)}`}
                      >
                        <span className={`session-title ${s.name ? "named" : ""}`}>{s.title}</span>
                        <span className="session-meta">
                          {formatRelative(s.updatedAt)} · {s.messageCount} 則{s.branchCount > 1 ? ` · ${s.branchCount} 分支` : ""}
                          {documentCounts[s.id] ? <span className="doc-count" title="工作目錄檔案數">📄 {documentCounts[s.id]}</span> : null}
                        </span>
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
