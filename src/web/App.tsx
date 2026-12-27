import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SessionView } from "../core/types";
import { fetchSession, fetchSessions, type SessionList } from "./api";
import { Conversation, type ViewOptions } from "./components/Conversation";
import { Outline } from "./components/Outline";
import { SessionSidebar } from "./components/SessionSidebar";
import { useTextSearch } from "./components/useTextSearch";
import { formatDateTime, formatRelative } from "./format";

const POLL_MS = 15_000;

interface Route {
  sessionId: string | null;
  leaf: string | null;
}

function readRoute(): Route {
  const m = /^\/sessions\/([^/]+)\/?$/.exec(location.pathname);
  const leaf = new URLSearchParams(location.search).get("leaf");
  return { sessionId: m ? decodeURIComponent(m[1]) : null, leaf };
}

function routeUrl(r: Route): string {
  if (!r.sessionId) return "/";
  return `/sessions/${encodeURIComponent(r.sessionId)}${r.leaf ? `?leaf=${encodeURIComponent(r.leaf)}` : ""}`;
}

function useTheme() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "light");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const toggle = () =>
    setTheme((t) => {
      const next = t === "dark" ? "light" : "dark";
      try {
        localStorage.setItem("pi-viewer-theme", next);
      } catch {
        // storage disabled
      }
      return next;
    });
  return { theme, toggle };
}

const NEAR_BOTTOM_PX = 120;

/**
 * Scroll to the end and keep re-applying until the height settles: items use
 * `content-visibility: auto`, so real heights replace estimates as they render.
 */
function stickToBottom(el: HTMLElement) {
  let lastHeight = -1;
  let stable = 0;
  let frames = 0;
  const step = () => {
    el.scrollTop = el.scrollHeight;
    stable = el.scrollHeight === lastHeight ? stable + 1 : 0;
    lastHeight = el.scrollHeight;
    if (stable < 3 && ++frames < 60) requestAnimationFrame(step);
  };
  step();
}

export function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [list, setList] = useState<SessionList | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [view, setView] = useState<SessionView | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [hasNew, setHasNew] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<ViewOptions>({ showThinking: false, tools: { open: false, version: 0 } });
  const { theme, toggle: toggleTheme } = useTheme();

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  /** After a view loads: "bottom" for a fresh open, "keep" for a background refresh. */
  const pendingScroll = useRef<"bottom" | "keep" | null>(null);
  const loadedUpdatedAt = useRef<string | null>(null);

  const navigate = useCallback((next: Route) => {
    history.pushState(null, "", routeUrl(next));
    setRoute(next);
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(readRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const loadList = useCallback(async (refresh = false) => {
    try {
      const data = await fetchSessions(refresh);
      setList(data);
      setListError(data.error ?? null);
      return data;
    } catch (err) {
      setListError((err as Error).message);
      return null;
    }
  }, []);

  const loadView = useCallback(async (r: Route, mode: "bottom" | "keep") => {
    if (!r.sessionId) return;
    if (mode === "bottom") setLoading(true);
    try {
      const data = await fetchSession(r.sessionId, r.leaf);
      pendingScroll.current = mode;
      loadedUpdatedAt.current = data.summary.updatedAt;
      setView(data);
      setViewError(null);
    } catch (err) {
      if (mode === "bottom") {
        setView(null);
        setViewError((err as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    setHasNew(false);
    if (route.sessionId) void loadView(route, "bottom");
    else setView(null);
  }, [route, loadView]);

  useEffect(() => {
    document.title = view ? `${view.summary.title} · Pi Viewer` : "Pi Viewer";
  }, [view]);

  // Background refresh: poll the list while visible; reload the open session
  // when it changed. Following the bottom is kept; reading position is not lost.
  useEffect(() => {
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const data = await loadList();
      const id = route.sessionId;
      if (!data || !id) return;
      const s = data.sessions.find((x) => x.id === id);
      if (s && loadedUpdatedAt.current && s.updatedAt !== loadedUpdatedAt.current && !route.leaf) {
        const el = scrollRef.current;
        const following = !!el && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
        await loadView(route, following ? "bottom" : "keep");
        if (!following) setHasNew(true);
      }
    };
    const timer = setInterval(tick, POLL_MS);
    const onFocus = () => void tick();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [route, loadList, loadView]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !pendingScroll.current) return;
    if (pendingScroll.current === "bottom") stickToBottom(el);
    pendingScroll.current = null;
  }, [view]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    setAtBottom(bottom);
    if (bottom) setHasNew(false);
  };

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (el) stickToBottom(el);
    setHasNew(false);
  };

  const searchKey = useMemo(() => ({ view, options }), [view, options]);
  const search = useTextSearch(contentRef, query, searchKey);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === "/" && !typing && view) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view]);

  const sessions = list?.sessions ?? [];
  const summary = view?.summary;

  return (
    <div className="app">
      <header className="topbar">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate({ sessionId: null, leaf: null });
          }}
        >
          <span className="logo">π</span> Pi Viewer
        </a>
        <span className="muted small">{list ? `${sessions.length} 個對話` : "載入中…"}</span>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          title="重新掃描"
          onClick={async () => {
            await loadList(true);
            if (route.sessionId) await loadView(route, "keep");
          }}
        >
          ⟳
        </button>
        <button type="button" className="icon-btn" title="切換深色／淺色" onClick={toggleTheme}>
          {theme === "dark" ? "☀" : "☾"}
        </button>
      </header>

      <div className="layout">
        <SessionSidebar sessions={sessions} selectedId={route.sessionId} onSelect={(id) => navigate({ sessionId: id, leaf: null })} />

        <main className="main">
          {listError && <div className="banner error">{listError}</div>}
          {!route.sessionId && (
            <div className="welcome">
              <h1>Pi Viewer</h1>
              <p>從左側選擇一個對話開始閱讀。</p>
              {list && list.invalidFiles > 0 && <p className="muted small">{list.invalidFiles} 個檔案無法解析，已略過。</p>}
            </div>
          )}
          {route.sessionId && viewError && <div className="banner error">無法開啟對話：{viewError}</div>}
          {route.sessionId && summary && view && (
            <>
              <div className="conv-header">
                <div className="conv-title-row">
                  <h1 className="conv-title" title={summary.title}>
                    {summary.title}
                  </h1>
                  {view.branches.length > 1 && (
                    <select
                      className="branch-select"
                      value={view.leafId ?? ""}
                      onChange={(e) => {
                        const b = view.branches.find((x) => x.leafId === e.target.value);
                        navigate({ sessionId: route.sessionId, leaf: b?.isLatest ? null : e.target.value });
                      }}
                      title="切換分支"
                    >
                      {view.branches.map((b) => (
                        <option key={b.leafId} value={b.leafId}>
                          {b.isLatest ? "★ 最新分支" : `分支 · ${formatRelative(b.timestamp)}`} — {b.preview}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="conv-meta muted small">
                  <span title={summary.cwd}>{summary.cwd}</span>
                  <span>建立 {formatDateTime(summary.createdAt)}</span>
                  <span>更新 {formatRelative(summary.updatedAt)}</span>
                  <span>{summary.messageCount} 則訊息</span>
                  <span className="mono" title="Session ID">
                    {summary.id}
                  </span>
                </div>
                <div className="toolbar">
                  <div className="search">
                    <input
                      ref={searchRef}
                      type="search"
                      placeholder="搜尋此對話（/）"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (e.shiftKey) search.prev();
                          else search.next();
                        } else if (e.key === "Escape") {
                          setQuery("");
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                      aria-label="搜尋此對話"
                    />
                    {query.trim() && (
                      <>
                        <span className="muted small match-count">
                          {search.count ? `${search.current + 1 || "-"}/${search.count}` : "0 筆"}
                        </span>
                        <button type="button" className="icon-btn small" onClick={search.prev} disabled={!search.count} title="上一個（Shift+Enter）">
                          ↑
                        </button>
                        <button type="button" className="icon-btn small" onClick={search.next} disabled={!search.count} title="下一個（Enter）">
                          ↓
                        </button>
                      </>
                    )}
                  </div>
                  <label className="toggle">
                    <input type="checkbox" checked={options.showThinking} onChange={(e) => setOptions((o) => ({ ...o, showThinking: e.target.checked }))} />
                    顯示思考
                  </label>
                  <button type="button" className="text-btn" onClick={() => setOptions((o) => ({ ...o, tools: { open: true, version: o.tools.version + 1 } }))}>
                    展開工具
                  </button>
                  <button type="button" className="text-btn" onClick={() => setOptions((o) => ({ ...o, tools: { open: false, version: o.tools.version + 1 } }))}>
                    收合工具
                  </button>
                </div>
                {(view.warnings.skippedLines > 0 || view.warnings.unterminatedTail) && (
                  <div className="banner warn small">
                    {view.warnings.skippedLines > 0 && `略過 ${view.warnings.skippedLines} 行損毀資料。`}
                    {view.warnings.unterminatedTail && "最後一行尚未寫完，將於下次重新整理時讀取。"}
                  </div>
                )}
              </div>
              <div className="scroll" ref={scrollRef} onScroll={onScroll}>
                <div className="conversation" ref={contentRef} aria-busy={loading}>
                  <Conversation items={view.items} options={options} />
                </div>
              </div>
              {(!atBottom || hasNew) && (
                <button type="button" className={`jump-latest ${hasNew ? "has-new" : ""}`} onClick={jumpToLatest}>
                  {hasNew ? "↓ 有新內容" : "↓ 最新訊息"}
                </button>
              )}
            </>
          )}
          {route.sessionId && !view && !viewError && <div className="empty">載入中…</div>}
        </main>

        <aside className="right-panel">{view && <Outline items={view.items} scrollRef={scrollRef} />}</aside>
      </div>
    </div>
  );
}
