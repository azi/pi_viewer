import type { SessionSummary, SessionView } from "../core/types";

export interface SessionList {
  sessions: SessionSummary[];
  invalidFiles: number;
  duplicateIds: number;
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

export function fetchSession(id: string, leaf?: string | null): Promise<SessionView> {
  const q = leaf ? `?leaf=${encodeURIComponent(leaf)}` : "";
  return getJson(`/api/sessions/${encodeURIComponent(id)}${q}`);
}
