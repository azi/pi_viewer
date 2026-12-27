/** Synthetic Pi session builders. Never use real sessions in tests. */
export const SESSION_ID = "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee";

let clock = Date.parse("2026-10-01T10:00:00.000Z");
const ts = () => new Date((clock += 1000)).toISOString();

export function header(extra: Record<string, unknown> = {}) {
  return { type: "session", version: 3, id: SESSION_ID, timestamp: "2026-10-01T10:00:00.000Z", cwd: "/proj/demo", ...extra };
}

export function user(id: string, parentId: string | null, text: string) {
  return { type: "message", id, parentId, timestamp: ts(), message: { role: "user", content: [{ type: "text", text }] } };
}

export function assistant(id: string, parentId: string | null, content: unknown[], extra: Record<string, unknown> = {}) {
  return { type: "message", id, parentId, timestamp: ts(), message: { role: "assistant", content, model: "test-model", stopReason: "stop", ...extra } };
}

export function toolResult(id: string, parentId: string | null, toolCallId: string, text: string, isError = false) {
  return { type: "message", id, parentId, timestamp: ts(), message: { role: "toolResult", toolCallId, toolName: "bash", content: [{ type: "text", text }], isError } };
}

export function jsonl(entries: unknown[], trailingNewline = true): string {
  return entries.map((e) => JSON.stringify(e)).join("\n") + (trailingNewline ? "\n" : "");
}

/**
 * root u1 → a1 ─┬─ u2 → a2           (abandoned branch)
 *               └─ u3 → a3 (tool) → r3 → a4   (latest, last in file)
 */
export function branchedSession(): unknown[] {
  return [
    header(),
    { type: "model_change", id: "m0", parentId: null, timestamp: ts(), provider: "x", modelId: "test-model" },
    user("u1", "m0", "First question"),
    assistant("a1", "u1", [{ type: "text", text: "First answer" }]),
    user("u2", "a1", "Abandoned branch question"),
    assistant("a2", "u2", [{ type: "text", text: "Abandoned answer" }]),
    user("u3", "a1", "Second question on main branch"),
    assistant("a3", "u3", [
      { type: "thinking", thinking: "let me run something" },
      { type: "toolCall", id: "call-1", name: "bash", arguments: { command: "ls -la" } },
    ]),
    toolResult("r3", "a3", "call-1", "file-a\nfile-b"),
    assistant("a4", "r3", [{ type: "text", text: "Done listing" }]),
    { type: "session_info", id: "n1", parentId: "a4", timestamp: ts(), name: "Demo session" },
    { type: "label", id: "l1", parentId: "n1", timestamp: ts(), targetId: "u3", label: "checkpoint" },
  ];
}
