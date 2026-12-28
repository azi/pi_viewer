import { describe, expect, it } from "vitest";
import type { SessionSummary } from "../src/core/types.js";
import { buildSidebarGroups, isShortSession } from "../src/web/session-groups.js";

let n = 0;
function s(cwd: string, userMessageCount: number, extra: Partial<SessionSummary> = {}): SessionSummary {
  n++;
  return { id: `s${n}`, name: null, title: `t${n}`, cwd, createdAt: null, updatedAt: `2026-10-${String(n).padStart(2, "0")}T00:00:00Z`, messageCount: userMessageCount * 2, userMessageCount, branchCount: 1, ...extra };
}

const quick = s("/proj", 1, { title: "sql order by?" });
const named = s("/proj", 1, { name: "kept" });
const withDocs = s("/proj", 2);
const long = s("/proj", 4);
const onlyShort = s("/proj/tmp", 3, { title: ":q" });
const all = [quick, named, withDocs, long, onlyShort];
const docs = { [withDocs.id]: 2 };
const ids = (r: ReturnType<typeof buildSidebarGroups>) => r.groups.map((g) => [g.cwd, g.items.map((i) => i.session.id), g.hiddenCount]);

describe("short sessions", () => {
  it("are unnamed, have <= 3 user messages and no workspace files", () => {
    expect(isShortSession(quick, undefined)).toBe(true);
    expect(isShortSession(onlyShort, undefined)).toBe(true);
    expect(isShortSession(named, undefined)).toBe(false);
    expect(isShortSession(withDocs, 2)).toBe(false);
    expect(isShortSession(long, undefined)).toBe(false);
  });

  it("are folded by default, counted per folder, and folders with only short sessions disappear", () => {
    const r = buildSidebarGroups(all, docs, { query: "", showShort: false, selectedId: null });
    expect(r.shortTotal).toBe(2);
    expect(ids(r)).toEqual([["/proj", [named.id, withDocs.id, long.id], 1]]);
  });

  it("return to their own folder when shown, flagged as short", () => {
    const r = buildSidebarGroups(all, docs, { query: "", showShort: true, selectedId: null });
    expect(ids(r)).toEqual([
      ["/proj/tmp", [onlyShort.id], 0],
      ["/proj", [quick.id, named.id, withDocs.id, long.id], 0],
    ]);
    expect(r.groups[1].items.find((i) => i.session.id === quick.id)?.short).toBe(true);
  });

  it("are always found by the filter and shown when open", () => {
    expect(ids(buildSidebarGroups(all, docs, { query: "sql", showShort: false, selectedId: null }))).toEqual([["/proj", [quick.id], 0]]);
    expect(ids(buildSidebarGroups(all, docs, { query: "", showShort: false, selectedId: onlyShort.id }))[0]).toEqual(["/proj/tmp", [onlyShort.id], 0]);
  });

  it("keep folder order stable whether shown or not", () => {
    const hidden = buildSidebarGroups([...all, s("/proj/other", 5)], docs, { query: "", showShort: false, selectedId: null });
    expect(hidden.groups.map((g) => g.cwd)).toEqual(["/proj/other", "/proj"]);
  });
});
