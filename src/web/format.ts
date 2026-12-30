const dateTime = new Intl.DateTimeFormat("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const timeOnly = new Intl.DateTimeFormat("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });
const relative = new Intl.RelativeTimeFormat("zh-TW", { numeric: "auto" });

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : dateTime.format(d);
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : timeOnly.format(d);
}

export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const sec = Math.round((t - now) / 1000);
  const abs = Math.abs(sec);
  if (abs < 60) return relative.format(sec, "second");
  if (abs < 3600) return relative.format(Math.round(sec / 60), "minute");
  if (abs < 86400) return relative.format(Math.round(sec / 3600), "hour");
  if (abs < 86400 * 30) return relative.format(Math.round(sec / 86400), "day");
  return formatDateTime(iso).slice(0, 10);
}

export function firstLine(text: string, max = 80): string {
  const line = text.trim().split("\n").find((l) => l.trim()) ?? "";
  const clean = line.trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Last path segment of a cwd, for compact group labels. */
export function projectName(cwd: string): string {
  const parts = cwd.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? cwd;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const KIND_ICON: Record<string, string> = { markdown: "📄", html: "🌐", spreadsheet: "📊", image: "🖼", pdf: "📕", text: "📃", other: "📦" };
export function kindIcon(kind: string): string {
  return KIND_ICON[kind] ?? "📦";
}

export const AREA_LABEL: Record<string, string> = { inbox: "輸入", output: "產出", progress: "進度", legacy: "舊文件" };

/**
 * Resolve a relative link inside a study document to a study-root path.
 * Returns null for absolute/external URLs, or when the link leaves the study root.
 */
export function resolveStudyPath(baseDir: string, url: string): { path: string; suffix: string } | null {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#|\?)/i.test(url)) return null;
  const cut = url.search(/[?#]/);
  const pathPart = cut === -1 ? url : url.slice(0, cut);
  const suffix = cut === -1 ? "" : url.slice(cut);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return null;
  }
  const out: string[] = baseDir ? baseDir.split("/") : [];
  for (const seg of decoded.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.length ? { path: out.join("/"), suffix } : null;
}

export function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}
