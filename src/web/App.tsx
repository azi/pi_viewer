import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { DocumentInfo, DocumentListItem, SessionView, WorkspaceView } from "../core/types";
import { fetchDocuments, fetchSession, fetchSessions, fetchWorkspace, type SessionList } from "./api";
import { Conversation, type ViewOptions } from "./components/Conversation";
import { DocumentLibrary } from "./components/DocumentLibrary";
import { DocumentViewer } from "./components/DocumentViewer";
import { ProgressPanel, ProgressReader } from "./components/ProgressPanel";
import { Outline } from "./components/Outline";
import { SessionSidebar } from "./components/SessionSidebar";
import { useTextSearch } from "./components/useTextSearch";
import { WorkspacePanel } from "./components/WorkspacePanel";
import { formatDateTime, formatRelative } from "./format";
import { PANEL_MAX, PANEL_MIN, usePanelWidths, type Side } from "./usePanelWidths";

const POLL_MS = 15_000;

/** conv = conversation only, doc = document only, split = side by side. */
type Pane = "conv" | "doc" | "split";

interface Route {
  page: "home" | "session" | "library" | "document";
  sessionId: string | null;
  leaf: string | null;
  item?: string | null;
  /** Study path of the open document. */
  doc: string | null;
  pane: Pane;
}

const HOME: Route = { page: "home", sessionId: null, leaf: null, doc: null, pane: "conv" };

function decodePath(rest: string): string | null {
  try {
    return rest.split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

function readRoute(): Route {
  const q = new URLSearchParams(location.search);
  const session = /^\/sessions\/([^/]+)\/?$/.exec(location.pathname);
  if (session) {
    const doc = q.get("doc");
    const pane = q.get("view");
    return { page: "session", sessionId: decodeURIComponent(session[1]), leaf: q.get("leaf"), item: q.get("item"), doc, pane: doc ? (pane === "split" ? "split" : "doc") : "conv" };
  }
  if (/^\/documents\/?$/.test(location.pathname)) return { ...HOME, page: "library" };
  const doc = /^\/documents\/(.+)$/.exec(location.pathname);
  if (doc) {
    const path = decodePath(doc[1]);
    if (path) return { ...HOME, page: "document", doc: path };
  }
  return HOME;
}

function routeUrl(r: Route): string {
  switch (r.page) {
    case "library":
      return "/documents";
    case "document":
      return `/documents/${encodePath(r.doc ?? "")}`;
    case "session": {
      const q = new URLSearchParams();
      if (r.leaf) q.set("leaf", r.leaf);
      if (r.item) q.set("item", r.item);
      if (r.doc && r.pane !== "conv") {
        q.set("doc", r.doc);
        if (r.pane === "split") q.set("view", "split");
      }
      const qs = q.toString();
      return `/sessions/${encodeURIComponent(r.sessionId ?? "")}${qs ? `?${qs}` : ""}`;
    }
    default:
      return "/";
  }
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
const SPLIT_KEY = "pi-viewer-split";

/**
 * Keep the destination aligned until the height settles: items use
 * `content-visibility: auto`, so real heights replace estimates as they render.
 */
function alignScroll(el: HTMLElement, target?: HTMLElement | null) {
  let frame = 0;
  if (target) {
    target.classList.add("linked-item");
    target.addEventListener("animationend", () => target.classList.remove("linked-item"), { once: true });
  }
  let lastHeight = -1;
  let stable = 0;
  let frames = 0;
  const step = () => {
    if (target) target.scrollIntoView({ block: "start" });
    else el.scrollTop = el.scrollHeight;
    stable = el.scrollHeight === lastHeight ? stable + 1 : 0;
    lastHeight = el.scrollHeight;
    if (stable < 3 && ++frames < 60) frame = requestAnimationFrame(step);
  };
  step();
  return () => cancelAnimationFrame(frame);
}

function useSplitWidth() {
  const [pct, setPct] = useState(() => {
    const saved = Number(localStorage.getItem(SPLIT_KEY));
    return saved >= 25 && saved <= 75 ? saved : 50;
  });
  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const container = e.currentTarget.parentElement;
    if (!container) return;
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const rect = container.getBoundingClientRect();
    let last = pct;
    const move = (ev: PointerEvent) => {
      last = Math.min(75, Math.max(25, ((ev.clientX - rect.left) / rect.width) * 100));
      setPct(last);
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      try {
        localStorage.setItem(SPLIT_KEY, String(Math.round(last)));
      } catch {
        // storage disabled
      }
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };
  return { pct, startDrag };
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
  /** What the tool blocks look like now; "mixed" after a manual toggle. Starts collapsed (the default). */
  const [toolsMode, setToolsMode] = useState<"expanded" | "collapsed" | "mixed">("collapsed");
  const onToolToggle = useCallback(() => setToolsMode("mixed"), []);
  const linkSession = view?.summary.id;
  const linkLeaf = view?.branches.find((b) => b.leafId === view.leafId && !b.isLatest)?.leafId ?? null;
  const viewOptions = useMemo<ViewOptions>(() => ({
    ...options, onToolToggle,
    itemUrl: (item) => location.origin + routeUrl({ ...HOME, page: "session", sessionId: linkSession ?? null, leaf: linkLeaf, item }),
  }), [options, onToolToggle, linkSession, linkLeaf]);
  const setAllTools = (open: boolean) => {
    setOptions((o) => ({ ...o, tools: { open, version: o.tools.version + 1 } }));
    setToolsMode(open ? "expanded" : "collapsed");
  };
  const [refreshKey, setRefreshKey] = useState(0);
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentListItem[] | null>(null);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const { theme, toggle: toggleTheme } = useTheme();
  const split = useSplitWidth();

  const layoutRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const pendingScroll = useRef<"initial" | "bottom" | "keep" | null>(null);
  const loadedProgressAt = useRef<string | undefined>(undefined);
  const loadedUpdatedAt = useRef<string | null>(null);
  /** Conversation scroll position, restored when returning from the document pane. */
  const savedScroll = useRef<number | null>(null);
  const item = route.item ?? null;

  const convVisible = route.page === "session" && route.pane !== "doc";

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

  const loadView = useCallback(async (sessionId: string, leaf: string | null, mode: "initial" | "bottom" | "keep") => {
    const request = ++requestId.current;
    if (mode === "initial") setLoading(true);
    try {
      const data = await fetchSession(sessionId, leaf, item);
      if (request !== requestId.current) return;
      pendingScroll.current = mode;
      loadedUpdatedAt.current = data.summary.updatedAt;
      loadedProgressAt.current = data.progress?.updated;
      setView(data);
      setViewError(null);
    } catch (err) {
      if (request === requestId.current && mode === "initial") {
        setView(null);
        setViewError((err as Error).message);
      }
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [item]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // Reload the conversation only when the session or branch changes, not when a document opens.
  const sessionId = route.page === "session" ? route.sessionId : null;
  const leaf = route.page === "session" ? route.leaf : null;
  useEffect(() => {
    setHasNew(false);
    savedScroll.current = null;
    // A newly opened conversation follows the last bulk choice, so it is uniform again.
    setToolsMode((m) => (m === "mixed" ? (options.tools.version > 0 && options.tools.open ? "expanded" : "collapsed") : m));
    loadedUpdatedAt.current = null;
    pendingScroll.current = null;
    if (sessionId) void loadView(sessionId, leaf, "initial");
    else setView(null);
    return () => { requestId.current++; };
  }, [sessionId, leaf, loadView]); // eslint-disable-line react-hooks/exhaustive-deps

  // Workspace of the open session.
  useEffect(() => {
    if (!sessionId) {
      setWorkspace(null);
      return;
    }
    let cancelled = false;
    fetchWorkspace(sessionId).then(
      (w) => {
        if (cancelled) return;
        setWorkspace(w);
        setWorkspaceError(null);
      },
      (e: Error) => !cancelled && setWorkspaceError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [sessionId, refreshKey]);

  useEffect(() => {
    setWorkspace(null);
  }, [sessionId]);

  // Library data for the library and document pages.
  const needsLibrary = route.page === "library" || route.page === "document";
  useEffect(() => {
    if (!needsLibrary) return;
    let cancelled = false;
    fetchDocuments().then(
      (d) => {
        if (cancelled) return;
        setDocuments(d.documents);
        setDocumentsError(d.error ?? null);
      },
      (e: Error) => !cancelled && setDocumentsError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [needsLibrary, refreshKey]);

  useEffect(() => {
    const title = route.page === "library" ? "文件庫" : route.page === "document" ? route.doc?.split("/").pop() : view?.summary.title;
    document.title = title ? `${title} · Pi Viewer` : "Pi Viewer";
  }, [route, view]);

  // Background refresh: poll while visible; reload the open session when it changed.
  // Following the bottom is kept; reading position is not lost.
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      setRefreshKey((k) => k + 1);
      const data = await loadList();
      if (cancelled || !data || !sessionId) return;
      const s = data.sessions.find((x) => x.id === sessionId);
      if (!s || !loadedUpdatedAt.current) return;
      if (s.updatedAt !== loadedUpdatedAt.current && !leaf) {
        const el = scrollRef.current;
        const following = !item && convVisible && !!el && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
        await loadView(sessionId, leaf, following ? "bottom" : "keep");
        if (!cancelled && !following) setHasNew(true);
      } else if (s.progress?.updated !== loadedProgressAt.current) {
        await loadView(sessionId, leaf, "keep");
      }
    };
    const timer = setInterval(tick, POLL_MS);
    const onFocus = () => void tick();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [sessionId, leaf, convVisible, loadList, loadView]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !convVisible) return;
    const mode = pendingScroll.current;
    pendingScroll.current = null;
    if (mode === "initial" || mode === "bottom") {
      const id = mode === "initial" && view?.target?.itemId;
      return alignScroll(el, id ? document.getElementById(`item-${id}`) : null);
    }
    if (!mode && savedScroll.current !== null) el.scrollTop = savedScroll.current;
  }, [view, convVisible]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    savedScroll.current = el.scrollTop;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    setAtBottom(bottom);
    if (bottom) setHasNew(false);
  };

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (el) alignScroll(el);
    setHasNew(false);
  };

  const searchKey = useMemo(() => ({ view, options, pane: route.pane }), [view, options, route.pane]);
  const search = useTextSearch(contentRef, convVisible ? query : "", searchKey);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if (e.key === "/" && !typing && view && convVisible) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, convVisible]);

  const sessions = list?.sessions ?? [];
  const summary = view?.summary;

  const sessionDoc: DocumentInfo | null = useMemo(() => {
    if (route.page !== "session" || !route.doc || !workspace) return null;
    return [...workspace.output, ...workspace.inbox].find((d) => d.path === route.doc) ?? null;
  }, [route, workspace]);

  const libraryDoc: DocumentListItem | null = useMemo(() => (route.page === "document" && documents ? documents.find((d) => d.path === route.doc) ?? null : null), [route, documents]);

  const openSessionDoc = (d: DocumentInfo) => navigate({ ...route, doc: d.path, pane: route.pane === "split" ? "split" : "doc" });
  const setPane = (pane: Pane) => navigate({ ...route, pane });
  const openLibraryDoc = (path: string) => navigate({ ...HOME, page: "document", doc: path });
  const openSessionWithDoc = (id: string, path: string) => navigate({ page: "session", sessionId: id, leaf: null, doc: path, pane: "split" });

  const nav = (page: "home" | "library", label: string) => (
    <a
      href={page === "library" ? "/documents" : "/"}
      className={`nav-link ${(page === "library" ? route.page === "library" || route.page === "document" : route.page === "home" || route.page === "session") ? "active" : ""}`}
      onClick={(e) => {
        e.preventDefault();
        navigate(page === "library" ? { ...HOME, page: "library" } : HOME);
      }}
    >
      {label}
    </a>
  );

  const hasRightPanel = route.page === "session";
  const panels = usePanelWidths(layoutRef, hasRightPanel);
  const handle = (side: Side) => (
    <div
      className={`panel-handle ${side}`}
      style={side === "left" ? { left: panels.widths.left - 4 } : { right: panels.widths.right - 4 }}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "left" ? "調整左側欄寬度" : "調整右側欄寬度"}
      aria-valuenow={panels.widths[side]}
      aria-valuemin={PANEL_MIN}
      aria-valuemax={PANEL_MAX}
      tabIndex={0}
      title="拖曳調整寬度，雙擊恢復預設"
      onPointerDown={panels.startDrag(side)}
      onDoubleClick={() => panels.reset(side)}
      onKeyDown={panels.onKey(side)}
    />
  );

  return (
    <div className="app">
      <header className="topbar">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate(HOME);
          }}
        >
          <span className="logo">π</span> Pi Viewer
        </a>
        <nav className="nav">
          {nav("home", "對話")}
          {nav("library", "文件庫")}
        </nav>
        <span className="muted small">{list ? `${sessions.length} 個對話` : "載入中…"}</span>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          title="重新掃描"
          onClick={async () => {
            await loadList(true);
            setRefreshKey((k) => k + 1);
            if (sessionId) await loadView(sessionId, leaf, "keep");
          }}
        >
          ⟳
        </button>
        <button type="button" className="icon-btn" title="切換深色／淺色" onClick={toggleTheme}>
          {theme === "dark" ? "☀" : "☾"}
        </button>
      </header>

      <div
        ref={layoutRef}
        className={`layout ${hasRightPanel ? "" : "no-right"}`}
        style={{ "--left-w": `${panels.widths.left}px`, "--right-w": `${panels.widths.right}px` } as CSSProperties}
      >
        {handle("left")}
        {hasRightPanel && handle("right")}
        <SessionSidebar
          sessions={sessions}
          documentCounts={list?.documentCounts ?? {}}
          selectedId={route.page === "session" ? route.sessionId : null}
          onSelect={(id) => navigate({ page: "session", sessionId: id, leaf: null, doc: null, pane: "conv" })}
        />

        <main className="main">
          {listError && <div className="banner error">{listError}</div>}

          {route.page === "home" && (
            <div className="welcome">
              <h1>Pi Viewer</h1>
              <p>從左側選擇一個對話開始閱讀，或打開文件庫瀏覽所有產出文件。</p>
              {list && list.invalidFiles > 0 && <p className="muted small">{list.invalidFiles} 個檔案無法解析，已略過。</p>}
            </div>
          )}

          {route.page === "library" && <DocumentLibrary documents={documents} error={documentsError} onOpen={openLibraryDoc} onOpenSession={openSessionWithDoc} />}

          {route.page === "document" &&
            (libraryDoc ? (
              <DocumentViewer
                doc={libraryDoc}
                refreshKey={refreshKey}
                actions={
                  <>
                    {libraryDoc.session && libraryDoc.sessionId && (
                      <button type="button" className="text-btn" onClick={() => openSessionWithDoc(libraryDoc.sessionId!, libraryDoc.path)} title={libraryDoc.session.title}>
                        💬 與來源對話並排
                      </button>
                    )}
                    {libraryDoc.sessionMissing && <span className="unlinked small">來源對話已不存在</span>}
                    <button type="button" className="text-btn" onClick={() => navigate({ ...HOME, page: "library" })}>
                      ← 文件庫
                    </button>
                  </>
                }
              />
            ) : (
              <div className="empty">{documents ? "找不到這份文件，可能已被移除。" : "載入中…"}</div>
            ))}

          {route.page === "session" && viewError && <div className="banner error">無法開啟對話：{viewError}</div>}
          {route.page === "session" && summary && view && (
            <>
              <div className="conv-header">
                <div className="conv-title-row">
                  <h1 className="conv-title" title={summary.title}>
                    {summary.title}
                  </h1>
                  {view.branches.length > 1 && convVisible && (
                    <select
                      className="branch-select"
                      value={view.leafId ?? ""}
                      onChange={(e) => {
                        const b = view.branches.find((x) => x.leafId === e.target.value);
                        navigate({ ...route, item: null, leaf: b?.isLatest ? null : e.target.value });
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
                  <div className="seg pane-tabs" role="tablist" aria-label="檢視">
                    <button type="button" role="tab" aria-selected={route.pane === "conv"} className={route.pane === "conv" ? "on" : ""} onClick={() => setPane("conv")}>
                      對話
                    </button>
                    <button type="button" role="tab" aria-selected={route.pane === "doc"} className={route.pane === "doc" ? "on" : ""} disabled={!route.doc} onClick={() => setPane("doc")} title={route.doc ? undefined : "從右側工作目錄選一份文件"}>
                      文件
                    </button>
                    <button type="button" role="tab" aria-selected={route.pane === "split"} className={route.pane === "split" ? "on" : ""} disabled={!route.doc} onClick={() => setPane("split")} title={route.doc ? undefined : "從右側工作目錄選一份文件"}>
                      並排
                    </button>
                  </div>
                </div>
                <div className="conv-meta muted small">
                  {view.progress && <ProgressReader key={summary.id} progress={view.progress} />}
                  <span title={summary.cwd}>{summary.cwd}</span>
                  <span>建立 {formatDateTime(summary.createdAt)}</span>
                  <span>更新 {formatRelative(summary.updatedAt)}</span>
                  <span>{summary.messageCount} 則訊息</span>
                  <span className="mono" title="Session ID">
                    {summary.id}
                  </span>
                </div>
                {convVisible && (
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
                          <span className="muted small match-count">{search.count ? `${search.current + 1 || "-"}/${search.count}` : "0 筆"}</span>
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
                    <div className="seg" role="group" aria-label="工具呼叫" title={toolsMode === "mixed" ? "部分工具已手動展開或收合" : undefined}>
                      <button type="button" className={toolsMode === "expanded" ? "on" : ""} aria-pressed={toolsMode === "expanded"} onClick={() => setAllTools(true)}>
                        展開工具
                      </button>
                      <button type="button" className={toolsMode === "collapsed" ? "on" : ""} aria-pressed={toolsMode === "collapsed"} onClick={() => setAllTools(false)}>
                        收合工具
                      </button>
                    </div>
                  </div>
                )}
                {convVisible && view.target && (!view.target.itemId || view.target.switchedBranch) && (
                  <div className="banner warn small" role="status">
                    {!view.target.itemId ? "找不到指定訊息，原文可能已移除或無法顯示。" : "原文位於其他分支，已切換至包含該訊息的分支。"}
                  </div>
                )}
                {(view.warnings.skippedLines > 0 || view.warnings.unterminatedTail) && (
                  <div className="banner warn small">
                    {view.warnings.skippedLines > 0 && `略過 ${view.warnings.skippedLines} 行損毀資料。`}
                    {view.warnings.unterminatedTail && "最後一行尚未寫完，將於下次重新整理時讀取。"}
                  </div>
                )}
              </div>

              <div className={`content pane-${route.pane}`}>
                <div className="conv-pane" hidden={!convVisible} style={route.pane === "split" ? { flexBasis: `${split.pct}%` } : undefined}>
                  <div className="scroll" ref={scrollRef} onScroll={onScroll}>
                    <div className="conversation" ref={contentRef} aria-busy={loading}>
                      <Conversation items={view.items} options={viewOptions} />
                    </div>
                  </div>
                  {convVisible && (!atBottom || hasNew) && (
                    <button type="button" className={`jump-latest ${hasNew ? "has-new" : ""}`} onClick={jumpToLatest}>
                      {hasNew ? "↓ 有新內容" : "↓ 最新訊息"}
                    </button>
                  )}
                </div>
                {route.pane === "split" && <div className="split-divider" onPointerDown={split.startDrag} role="separator" aria-orientation="vertical" aria-label="調整寬度" title="拖曳調整寬度" />}
                {route.pane !== "conv" && (
                  <div className="doc-pane">
                    {sessionDoc ? (
                      <DocumentViewer
                        doc={sessionDoc}
                        refreshKey={refreshKey}
                        actions={
                          <button type="button" className="icon-btn small" onClick={() => navigate({ ...route, doc: null, pane: "conv" })} title="關閉文件" aria-label="關閉文件">
                            ✕
                          </button>
                        }
                      />
                    ) : (
                      <div className="empty">{workspace ? "這份文件不在本 Session 的工作目錄中（可能已被移除）。" : "載入中…"}</div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
          {route.page === "session" && !view && !viewError && <div className="empty">載入中…</div>}
        </main>

        {hasRightPanel && (
          <aside className="right-panel">
            <ProgressPanel key={sessionId} progress={view?.progress}>
              {sessionId && <WorkspacePanel ws={workspace} error={workspaceError} selected={route.pane !== "conv" ? route.doc : null} onOpen={openSessionDoc} />}
              {view && convVisible && <Outline items={view.items} scrollRef={scrollRef} />}
            </ProgressPanel>
          </aside>
        )}
      </div>
    </div>
  );
}
