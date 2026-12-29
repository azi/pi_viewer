import { describe, expect, it } from "vitest";
import { parseJsonl, parseSession, SessionParseError } from "../src/core/session-parse.js";
import { buildView, summarize } from "../src/core/session-view.js";
import { assistant, branchedSession, header, jsonl, SESSION_ID, toolResult, user } from "./fixtures.js";

const userTexts = (view: ReturnType<typeof buildView>) =>
  view.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text);

describe("parseJsonl", () => {
  it("skips corrupt middle lines and counts them", () => {
    const text = `${JSON.stringify(header())}\n{not json\n${JSON.stringify(user("u1", null, "hi"))}\n`;
    const { raw, warnings } = parseJsonl(text);
    expect(raw).toHaveLength(2);
    expect(warnings).toEqual({ skippedLines: 1, unterminatedTail: false });
  });

  it("ignores a half-written last line", () => {
    const full = jsonl([header(), user("u1", null, "hi")]);
    const partial = full + JSON.stringify(user("u2", "u1", "second")).slice(0, 30);
    const { raw, warnings } = parseJsonl(partial);
    expect(raw).toHaveLength(2);
    expect(warnings.unterminatedTail).toBe(true);
    expect(warnings.skippedLines).toBe(0);
  });

  it("keeps a complete last line without trailing newline", () => {
    const { raw, warnings } = parseJsonl(jsonl([header(), user("u1", null, "hi")], false));
    expect(raw).toHaveLength(2);
    expect(warnings.unterminatedTail).toBe(false);
  });
});

describe("parseSession", () => {
  it("rejects files without a session header", () => {
    expect(() => parseSession(jsonl([user("u1", null, "hi")]))).toThrow(SessionParseError);
  });

  it("chains v1 (id-less) entries linearly in memory", () => {
    const v1 = [
      { type: "session", id: SESSION_ID, timestamp: "2024-01-01T00:00:00Z", cwd: "/old" },
      { type: "message", timestamp: "2024-01-01T00:00:01Z", message: { role: "user", content: "old question" } },
      { type: "message", timestamp: "2024-01-01T00:00:02Z", message: { role: "assistant", content: [{ type: "text", text: "old answer" }] } },
    ];
    const view = buildView(parseSession(jsonl(v1)));
    expect(view.items.map((i) => i.kind)).toEqual(["user", "assistant"]);
    expect(userTexts(view)).toEqual(["old question"]);
    expect(view.branches).toHaveLength(1);
  });
});

describe("buildView branches", () => {
  const session = parseSession(jsonl(branchedSession()));

  it("shows only the latest branch by default, never sibling branches", () => {
    const view = buildView(session);
    expect(userTexts(view)).toEqual(["First question", "Second question on main branch"]);
    expect(JSON.stringify(view.items)).not.toContain("Abandoned");
    expect(view.leafId).toBe("l1");
  });

  it("retains the selected branch and following messages for a shared target", () => {
    const view = buildView(session, "a2", undefined, "u1");
    expect(view.target).toEqual({ entryId: "u1", itemId: "u1", switchedBranch: false });
    expect(view.items.at(-1)?.id).toBe("a2");
  });

  it.each(["a3", "r3", "a4"])("locates folded entry %s on its own branch", (id) => {
    const view = buildView(session, "a2", undefined, id);
    expect(view.leafId).toBe("l1");
    expect(view.target).toEqual({ entryId: id, itemId: "a3", switchedBranch: true });
  });

  it.each(["missing", "m0"])("does not substitute a different message for %s", (id) => {
    const view = buildView(session, "a2", undefined, id);
    expect(view.target?.itemId).toBeNull();
    expect(view.leafId).toBe("a2");
  });

  it("can show another branch by leaf id", () => {
    const view = buildView(session, "a2");
    expect(userTexts(view)).toEqual(["First question", "Abandoned branch question"]);
  });

  it("falls back to the latest leaf for unknown leaf ids", () => {
    expect(buildView(session, "nope").leafId).toBe("l1");
  });

  it("lists branches newest first and marks the latest", () => {
    const view = buildView(session);
    expect(view.branches.map((b) => b.leafId)).toEqual(["l1", "a2"]);
    expect(view.branches[0]).toMatchObject({ isLatest: true, preview: "Second question on main branch" });
    expect(view.branches[1]).toMatchObject({ isLatest: false, preview: "Abandoned branch question" });
  });

  it("merges assistant turns, pairs tool results, keeps thinking, applies labels", () => {
    const view = buildView(session);
    const turn = view.items.at(-1)!;
    expect(turn.kind).toBe("assistant");
    if (turn.kind !== "assistant") return;
    expect(turn.blocks.map((b) => b.type)).toEqual(["thinking", "toolCall", "text"]);
    const call = turn.blocks[1];
    expect(call.type === "toolCall" && call.result?.text).toBe("file-a\nfile-b");
    expect(call.type === "toolCall" && JSON.parse(call.args)).toEqual({ command: "ls -la" });
    const labelled = view.items.find((i) => i.id === "u3");
    expect(labelled?.labels).toEqual(["checkpoint"]);
  });

  it("summarizes name, counts and branches", () => {
    const s = summarize(session);
    expect(s).toMatchObject({ id: SESSION_ID, name: "Demo session", title: "Demo session", cwd: "/proj/demo", userMessageCount: 3, messageCount: 7, branchCount: 2 });
  });

  it("uses the first user message as title when unnamed", () => {
    const entries = branchedSession().filter((e) => (e as { type: string }).type !== "session_info");
    expect(summarize(parseSession(jsonl(entries))).title).toBe("First question");
  });
});

describe("compaction", () => {
  it("keeps pre-compaction history and shows the compaction marker in place", () => {
    const entries = [
      header(),
      user("u1", null, "before compaction"),
      assistant("a1", "u1", [{ type: "text", text: "old answer" }]),
      { type: "compaction", id: "c1", parentId: "a1", timestamp: "2026-10-01T11:00:00Z", summary: "Summary of earlier work", firstKeptEntryId: "c1", tokensBefore: 50000 },
      user("u2", "c1", "after compaction"),
    ];
    const view = buildView(parseSession(jsonl(entries)));
    expect(view.items.map((i) => i.kind)).toEqual(["user", "assistant", "compaction", "user"]);
    const marker = view.items[2];
    expect(marker.kind === "compaction" && marker.summary).toBe("Summary of earlier work");
  });
});

describe("display filtering", () => {
  it("hides system prompts and hidden custom messages; shows bash executions", () => {
    const entries = [
      header(),
      { type: "message", id: "s1", parentId: null, timestamp: "2026-10-01T10:00:01Z", message: { role: "system", content: "SECRET PROMPT" } },
      { type: "custom_message", id: "cm1", parentId: "s1", timestamp: "2026-10-01T10:00:02Z", customType: "ext", content: "hidden", display: false },
      { type: "custom_message", id: "cm2", parentId: "cm1", timestamp: "2026-10-01T10:00:03Z", customType: "ext", content: "visible note", display: true },
      { type: "message", id: "b1", parentId: "cm2", timestamp: "2026-10-01T10:00:04Z", message: { role: "bashExecution", command: "pwd", output: "/proj", exitCode: 0 } },
    ];
    const view = buildView(parseSession(jsonl(entries)));
    const json = JSON.stringify(view.items);
    expect(json).not.toContain("SECRET PROMPT");
    expect(json).not.toContain("hidden");
    expect(view.items.map((i) => i.kind)).toEqual(["custom", "bash"]);
  });

  it("does not inline SVG images or oversize images", () => {
    const entries = [
      header(),
      user("u1", null, "q"),
      assistant("a1", "u1", [{ type: "toolCall", id: "c", name: "read", arguments: {} }]),
      {
        type: "message",
        id: "r1",
        parentId: "a1",
        timestamp: "2026-10-01T10:00:05Z",
        message: { role: "toolResult", toolCallId: "c", toolName: "read", isError: false, content: [{ type: "image", mimeType: "image/svg+xml", data: "PHN2Zz48L3N2Zz4=" }, { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }] },
      },
    ];
    const turn = buildView(parseSession(jsonl(entries))).items[1];
    const call = turn.kind === "assistant" ? turn.blocks[0] : null;
    const images = call?.type === "toolCall" ? call.result?.images ?? [] : [];
    expect(images[0].dataUrl).toBeUndefined();
    expect(images[1].dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it("attaches orphan tool results to a turn instead of dropping them", () => {
    const entries = [header(), user("u1", null, "q"), toolResult("r1", "u1", "missing-call", "orphan output")];
    const turn = buildView(parseSession(jsonl(entries))).items[1];
    expect(turn.kind).toBe("assistant");
    expect(JSON.stringify(turn)).toContain("orphan output");
  });
});

describe("pi_viewer extension messages", () => {
  it("labels /doc and /inbox messages compactly but keeps the full text", () => {
    const entries = [
      header(),
      user("u1", null, "q"),
      { type: "custom_message", id: "d1", parentId: "u1", timestamp: "2026-10-01T10:00:09Z", customType: "pi-viewer:doc", content: "[/doc] long instruction", display: true, details: { format: "xlsx", request: "比較表" } },
      { type: "custom_message", id: "i1", parentId: "d1", timestamp: "2026-10-01T10:00:10Z", customType: "pi-viewer:inbox", content: "[/inbox] read", display: true, details: { file: "req.xlsx", request: "" } },
      { type: "custom_message", id: "o1", parentId: "i1", timestamp: "2026-10-01T10:00:11Z", customType: "other-ext", content: "note", display: true, details: { format: "x" } },
    ];
    const items = buildView(parseSession(jsonl(entries))).items;
    expect(items.map((i) => (i.kind === "custom" ? i.summary : undefined))).toEqual([undefined, "📄 /doc · xlsx · 比較表", "📥 /inbox · req.xlsx", undefined]);
    expect(items[1].kind === "custom" && items[1].text).toBe("[/doc] long instruction");
  });
});
