import { memo, useState, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components, type UrlTransform } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { fileUrl } from "../api";
import { resolveStudyPath } from "../format";

/**
 * Markdown renderer. Raw HTML in the source is NOT rendered (react-markdown
 * escapes it by default), and unsafe URL schemes are stripped by its default
 * urlTransform. External images are blocked by the page CSP.
 */

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node as { props: { children?: ReactNode } }).props.children);
  }
  return "";
}

export function CopyButton({ text, label = "複製" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="copy-btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        } catch {
          // clipboard unavailable (non-secure context); ignore
        }
      }}
    >
      {copied ? "已複製" : label}
    </button>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const code = textOf(children).replace(/\n$/, "");
  const child = Array.isArray(children) ? children[0] : children;
  const className =
    child && typeof child === "object" && "props" in child
      ? String((child as { props: { className?: string } }).props.className ?? "")
      : "";
  const lang = /language-([\w+-]+)/.exec(className)?.[1] ?? "";
  return (
    <div className="code-block">
      <div className="code-head">
        <span>{lang || "text"}</span>
        <CopyButton text={code} />
      </div>
      <pre>{children}</pre>
    </div>
  );
}

const components: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
  // Images whose URL was dropped (external) show their alt text instead of a broken icon.
  img: ({ src, alt }) =>
    src ? <img src={src} alt={alt ?? ""} loading="lazy" /> : <span className="muted small">[外部圖片未載入{alt ? `：${alt}` : ""}]</span>,
  table: ({ children }) => (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  ),
};

/**
 * For study documents: relative images load from /files/…, relative links to
 * Markdown/HTML open in the Viewer, other relative links download the file.
 * Links that would leave the study root are dropped.
 */
function studyUrlTransform(baseDir: string): UrlTransform {
  return (url, key) => {
    const resolved = resolveStudyPath(baseDir, url);
    // External images would only be blocked by the CSP; drop them so nothing is even attempted.
    if (!resolved && key === "src") return url.startsWith("data:image/") ? defaultUrlTransform(url) : "";
    if (!resolved) return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url) || url.startsWith("#") ? defaultUrlTransform(url) : "";
    if (key === "src") return fileUrl(resolved.path);
    if (/\.(md|markdown|html?)$/i.test(resolved.path)) return `/documents/${resolved.path.split("/").map(encodeURIComponent).join("/")}${resolved.suffix}`;
    return fileUrl(resolved.path);
  };
}

export const Markdown = memo(function Markdown({ text, baseDir }: { text: string; /** Study-root folder of the document, enables relative links. */ baseDir?: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
        components={components}
        urlTransform={baseDir === undefined ? defaultUrlTransform : studyUrlTransform(baseDir)}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
