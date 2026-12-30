import type { DocumentInfo, WorkspaceView } from "../../core/types";
import { fileUrl } from "../api";
import { formatBytes, kindIcon } from "../format";

function FileList({ title, icon, files, selected, onOpen, empty }: { title: string; icon: string; files: DocumentInfo[]; selected: string | null; onOpen: (d: DocumentInfo) => void; empty: string }) {
  return (
    <div className="ws-group">
      <div className="ws-group-title">
        {icon} {title} <span className="count">{files.length}</span>
      </div>
      {files.length === 0 ? (
        <div className="ws-empty">{empty}</div>
      ) : (
        <ul>
          {files.map((f) => (
            <li key={f.path} className={f.path === selected ? "selected" : ""}>
              <button type="button" className="ws-file" onClick={() => onOpen(f)} title={`${f.name}（${formatBytes(f.bytes)}）`}>
                <span className="ws-icon">{kindIcon(f.kind)}</span>
                <span className="ws-name">{f.name}</span>
              </button>
              <a className="ws-dl" href={fileUrl(f.path, true)} download title="下載" aria-label={`下載 ${f.name}`}>
                ⤓
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Progress / output / inbox of the current session. Read-only: never creates the workspace. */
export function WorkspacePanel({ ws, error, selected, onOpen }: { ws: WorkspaceView | null; error: string | null; selected: string | null; onOpen: (d: DocumentInfo) => void }) {
  return (
    <div className="workspace-panel">
      <div className="panel-title">
        工作目錄
        {ws?.workspace && (
          <span className="ws-topic" title={ws.workspace.name}>
            {" "}
            · {ws.workspace.topic}
          </span>
        )}
      </div>
      {error && <div className="ws-empty error">{error}</div>}
      {!error && !ws && <div className="ws-empty">載入中…</div>}
      {ws && !ws.workspace && (
        <div className="ws-empty">
          尚未建立。在 Pi 中用 <code>/inbox</code> 放入檔案，或用 <code>/doc</code> 產出文件。
        </div>
      )}
      {ws?.conflicts.length ? <div className="ws-empty error">另有資料夾對應同一個 Session：{ws.conflicts.join("、")}</div> : null}
      {ws?.workspace && (
        <>
          {ws.progress.length > 0 && (
            <FileList title="進度" icon="📋" files={ws.progress} selected={selected} onOpen={onOpen} empty="" />
          )}
          <FileList title="產出" icon="📤" files={ws.output} selected={selected} onOpen={onOpen} empty="尚無文件（/doc）" />
          <FileList title="輸入" icon="📥" files={ws.inbox} selected={selected} onOpen={onOpen} empty="尚無檔案（/inbox）" />
        </>
      )}
    </div>
  );
}
