/**
 * Sidebar grouping and the "short session" rule.
 *
 * A session is short when it has at most SHORT_MAX_USER_MESSAGES user
 * messages, was never named, and owns no workspace files. Short sessions are
 * folded away by default but stay in their own folder when shown, and are
 * always reachable through the filter box or when they are the open session.
 */
import type { SessionSummary } from "../core/types";

export const SHORT_MAX_USER_MESSAGES = 3;

export function isShortSession(s: SessionSummary, documentCount: number | undefined): boolean {
  return s.userMessageCount <= SHORT_MAX_USER_MESSAGES && !s.name && !s.progress && !documentCount;
}

export interface SidebarItem {
  session: SessionSummary;
  short: boolean;
}

export interface SidebarGroup {
  cwd: string;
  items: SidebarItem[];
  /** Short sessions of this folder currently folded away. */
  hiddenCount: number;
  updatedAt: string;
}

function matches(s: SessionSummary, q: string): boolean {
  return [s.title, s.name ?? "", s.cwd, s.id].some((v) => v.toLowerCase().includes(q));
}

export function buildSidebarGroups(
  sessions: SessionSummary[],
  documentCounts: Record<string, number>,
  opts: { query: string; showShort: boolean; selectedId: string | null },
): { groups: SidebarGroup[]; shortTotal: number } {
  const q = opts.query.trim().toLowerCase();
  const map = new Map<string, SidebarGroup>();
  let shortTotal = 0;
  for (const s of sessions) {
    const short = isShortSession(s, documentCounts[s.id]);
    if (short) shortTotal++;
    // Folder order follows its newest session, whether or not that one is shown.
    const g = map.get(s.cwd) ?? { cwd: s.cwd, items: [], hiddenCount: 0, updatedAt: s.updatedAt };
    if (s.updatedAt > g.updatedAt) g.updatedAt = s.updatedAt;
    map.set(s.cwd, g);
    if (q && !matches(s, q)) continue;
    if (short && !opts.showShort && !q && s.id !== opts.selectedId) {
      g.hiddenCount++;
      continue;
    }
    g.items.push({ session: s, short });
  }
  const groups = [...map.values()].filter((g) => g.items.length > 0).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { groups, shortTotal };
}
