import { describe, expect, it } from "vitest";
import { dirOf, resolveStudyPath } from "../src/web/format.js";

describe("resolveStudyPath (relative links in study documents)", () => {
  const base = "sessions/ws/output";
  it.each([
    ["assets/a.png", "sessions/ws/output/assets/a.png", ""],
    ["./a.md#part", "sessions/ws/output/a.md", "#part"],
    ["../inbox/data.xlsx", "sessions/ws/inbox/data.xlsx", ""],
    ["%E5%9C%96.png", "sessions/ws/output/圖.png", ""],
  ])("%j -> %j", (url, path, suffix) => {
    expect(resolveStudyPath(base, url)).toEqual({ path, suffix });
  });

  it("leaves external and absolute URLs alone", () => {
    for (const url of ["https://x.y/a.png", "//x.y/a", "/etc/passwd", "#top", "?q=1", "mailto:a@b", "javascript:alert(1)", "data:image/png;base64,AA"]) {
      expect(resolveStudyPath(base, url)).toBeNull();
    }
  });

  it("refuses links that leave the study root", () => {
    expect(resolveStudyPath(base, "../../../../secret.md")).toBeNull();
    expect(resolveStudyPath("", "../x.md")).toBeNull();
    expect(resolveStudyPath("", "notes.md")).toEqual({ path: "notes.md", suffix: "" });
    expect(resolveStudyPath(base, "%E0%A4%A")).toBeNull(); // malformed escape
  });

  it("dirOf", () => {
    expect(dirOf("a/b/c.md")).toBe("a/b");
    expect(dirOf("c.md")).toBe("");
  });
});
