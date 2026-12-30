import { useRef, useState, type ReactNode } from "react";
import type { ProgressView } from "../../core/types";
import { formatDateTime } from "../format";
import { Markdown } from "./Markdown";

function Status({ progress: p }: { progress: ProgressView }) {
  const warning = p.freshness === "other-branch" ? "進度來自其他分支，可能不適用於目前對話。"
    : p.freshness === "unknown" ? "無法確認進度對應的原文。"
    : p.freshness > 0 ? `進度更新後有 ${p.freshness} 則新提問。` : null;
  return (
    <div className="progress-status">
      <strong>{p.state} · {p.milestone}</strong>
      <div className="muted small">更新 {formatDateTime(p.updated)}</div>
      {warning && <div className="banner warn small" role="status">{warning}</div>}
      <Markdown text={p.body} />
    </div>
  );
}

/** The existing workspace and outline remain together on a second tab. */
export function ProgressPanel({ progress, children }: { progress?: ProgressView; children: ReactNode }) {
  const [show, setShow] = useState(true);
  if (!progress) return children;
  return (
    <>
      <div className="seg progress-tabs" role="group" aria-label="右側欄">
        <button type="button" className={show ? "on" : ""} aria-pressed={show} onClick={() => setShow(true)}>進度</button>
        <button type="button" className={!show ? "on" : ""} aria-pressed={!show} onClick={() => setShow(false)}>文件與目錄</button>
      </div>
      {show ? <div className="progress-scroll">
        <ProgressReader progress={progress} startLog />
        <Status progress={progress} />
      </div> : children}
    </>
  );
}

/** Also reachable from the session header when the right sidebar is hidden. */
export function ProgressReader({ progress, startLog = false }: { progress: ProgressView; startLog?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<"status" | "log" | null>(null);
  return (
    <>
      <button type="button" className="text-btn progress-open" onClick={() => {
        setPage(startLog ? "log" : "status");
        dialog.current?.showModal();
      }}>{startLog ? "查看 Devlog" : "進度與 Devlog"}</button>
      <dialog className="progress-dialog" ref={dialog} aria-label="進度與 Devlog" onClose={() => setPage(null)}>
        <div className="progress-actions">
          <div className="seg">
            <button type="button" className={page === "status" ? "on" : ""} aria-pressed={page === "status"} onClick={() => setPage("status")}>進度</button>
            <button type="button" className={page === "log" ? "on" : ""} aria-pressed={page === "log"} onClick={() => setPage("log")}>Devlog</button>
          </div>
          <button type="button" className="text-btn" onClick={() => dialog.current?.close()}>關閉</button>
        </div>
        {page && <div className="progress-scroll" key={page}>
          {page === "status" ? <Status progress={progress} /> : progress.log === null
            ? <p>無法讀取 Devlog，請確認檔案存在且未超過 2 MiB。</p>
            : <Markdown text={progress.log} />}
        </div>}
      </dialog>
    </>
  );
}
