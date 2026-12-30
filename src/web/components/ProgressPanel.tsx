import { useRef, useState } from "react";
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

/** Also reachable from the session header when the right sidebar is hidden. */
export function ProgressReader({ progress }: { progress: ProgressView }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<"status" | "log" | null>(null);
  return (
    <>
      <button type="button" className="text-btn progress-open" onClick={() => {
        setPage("status");
        dialog.current?.showModal();
      }}>進度與 Devlog{progress.freshness !== 0 && " ⚠"}</button>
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
