import type { DocumentList, SessionSummary, SessionView, WorkspaceView } from "../core/types";

export interface SessionList {
  sessions: SessionSummary[];
  invalidFiles: number;
  duplicateIds: number;
  /** Number of workspace files per session id. */
  documentCounts: Record<string, number>;
  error?: string;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep status text
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function fetchSessions(refresh = false): Promise<SessionList> {
  return getJson(`/api/sessions${refresh ? "?refresh=1" : ""}`);
}

export function fetchSession(id: string, leaf?: string | null, item?: string | null): Promise<SessionView> {
  const params = new URLSearchParams();
  if (leaf) params.set("leaf", leaf);
  if (item) params.set("item", item);
  const q = params.size ? `?${params}` : "";
  return getJson(`/api/sessions/${encodeURIComponent(id)}${q}`);
}

export function fetchWorkspace(sessionId: string): Promise<WorkspaceView> {
  return getJson(`/api/sessions/${encodeURIComponent(sessionId)}/workspace`);
}

export function fetchDocuments(): Promise<DocumentList> {
  return getJson("/api/documents");
}

/** URL of a study file (path relative to the study root). */
export function fileUrl(path: string, download = false): string {
  return `/files/${path.split("/").map(encodeURIComponent).join("/")}${download ? "?download=1" : ""}`;
}

export async function fetchText(path: string): Promise<string> {
  const res = await fetch(fileUrl(path));
  if (!res.ok) throw new Error(res.status === 404 ? "檔案不存在或已移除" : `${res.status} ${res.statusText}`);
  return res.text();
}
