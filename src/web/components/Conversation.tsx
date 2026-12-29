import { memo, useEffect, useState, type ReactNode } from "react";
import type { AssistantBlock, DisplayItem, ImagePart, ToolResultView } from "../../core/types";
import { firstLine, formatTime } from "../format";
import { CopyButton, Markdown } from "./Markdown";

export interface ViewOptions {
  showThinking: boolean;
  itemUrl?: (id: string) => string;
  /** Bumped to force all tool groups open (true) or closed (false). */
  tools: { open: boolean; version: number };
  /** Called when the user opens/closes one tool block by hand (state becomes mixed). */
  onToolToggle?: () => void;
}

/** <details>-like block whose body is only rendered while open. */
function Collapsible({
  summary,
  className = "",
  defaultOpen = false,
  force,
  onUserToggle,
  children,
}: {
  summary: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  force?: { open: boolean; version: number };
  onUserToggle?: () => void;
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    if (force && force.version > 0) setOpen(force.open);
  }, [force?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`collapsible ${open ? "open" : ""} ${className}`}>
      <button
        type="button"
        className="collapsible-head"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          onUserToggle?.();
        }}
      >
        <span className="chevron" aria-hidden>
          ▸
        </span>
        {summary}
      </button>
      {open && <div className="collapsible-body">{children()}</div>}
    </div>
  );
}

function Images({ images }: { images: ImagePart[] }) {
  if (!images.length) return null;
  return (
    <div className="images">
      {images.map((img, i) =>
        img.dataUrl ? (
          <img key={i} src={img.dataUrl} alt={`image ${i + 1}`} loading="lazy" />
        ) : (
          <span key={i} className="muted">
            [圖片 {img.mimeType}, {Math.round(img.bytes / 1024)} KB，未內嵌]
          </span>
        ),
      )}
    </div>
  );
}

function Labels({ labels }: { labels?: string[] }) {
  if (!labels?.length) return null;
  return (
    <>
      {labels.map((l) => (
        <span key={l} className="label-badge" title="Pi label">
          🏷 {l}
        </span>
      ))}
    </>
  );
}

type ToolCall = Extract<AssistantBlock, { type: "toolCall" }>;

function toolHint(call: ToolCall): string {
  try {
    const args = JSON.parse(call.args) as Record<string, unknown>;
    for (const key of ["command", "path", "file_path", "pattern", "query", "url", "code"]) {
      if (typeof args[key] === "string" && args[key]) return firstLine(args[key] as string, 90);
    }
  } catch {
    // not JSON
  }
  return firstLine(call.args, 90);
}

function ResultBody({ result }: { result: ToolResultView }) {
  return (
    <>
      {result.text && <pre className={`tool-output ${result.isError ? "error" : ""}`}>{result.text}</pre>}
      {result.truncated && <div className="muted small">…輸出過長，僅顯示前段</div>}
      <Images images={result.images} />
    </>
  );
}

function ToolCallView({ call }: { call: ToolCall }) {
  const status = !call.result ? "pending" : call.result.isError ? "error" : "ok";
  return (
    <Collapsible
      className={`tool-call ${status}`}
      summary={
        <>
          <span className="tool-name">{call.name}</span>
          <span className="tool-hint">{toolHint(call)}</span>
          {status === "error" && <span className="tool-flag">error</span>}
          {status === "pending" && <span className="tool-flag muted">無結果</span>}
        </>
      }
    >
      {() => (
        <>
          {call.args && call.args !== "{}" && (
            <>
              <div className="tool-section">Arguments</div>
              <pre className="tool-args">{call.args}</pre>
              {call.argsTruncated && <div className="muted small">…參數過長，僅顯示前段</div>}
            </>
          )}
          {call.result && (
            <>
              <div className="tool-section">Result</div>
              <ResultBody result={call.result} />
            </>
          )}
        </>
      )}
    </Collapsible>
  );
}

function ToolGroup({ calls, options }: { calls: ToolCall[]; options: ViewOptions }) {
  const counts = new Map<string, number>();
  for (const c of calls) counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
  const breakdown = [...counts].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", ");
  const errors = calls.filter((c) => c.result?.isError).length;
  return (
    <Collapsible
      className="tool-group"
      force={options.tools}
      onUserToggle={options.onToolToggle}
      summary={
        <>
          <span>
            {calls.length} 個工具呼叫
          </span>
          <span className="tool-hint">{breakdown}</span>
          {errors > 0 && <span className="tool-flag">{errors} error</span>}
        </>
      }
    >
      {() => calls.map((c, i) => <ToolCallView key={c.callId || i} call={c} />)}
    </Collapsible>
  );
}

function AssistantBody({ blocks, options }: { blocks: AssistantBlock[]; options: ViewOptions }) {
  const out: ReactNode[] = [];
  let calls: ToolCall[] = [];
  const flush = () => {
    if (calls.length) out.push(<ToolGroup key={`tools-${out.length}`} calls={calls} options={options} />);
    calls = [];
  };
  blocks.forEach((b, i) => {
    if (b.type === "toolCall") {
      calls.push(b);
      return;
    }
    flush();
    if (b.type === "text") out.push(<Markdown key={i} text={b.text} />);
    else if (options.showThinking) {
      out.push(
        <div key={i} className="thinking">
          <div className="thinking-head">Thinking</div>
          <Markdown text={b.text} />
        </div>,
      );
    }
  });
  flush();
  return <>{out}</>;
}

function Header({ who, item, extra }: { who: string; item: DisplayItem; extra?: ReactNode }) {
  return (
    <div className="msg-head">
      <span className="who">{who}</span>
      {extra}
      <Labels labels={item.labels} />
      <span className="time" title={item.timestamp ?? ""}>
        {formatTime(item.timestamp)}
      </span>
    </div>
  );
}

const Item = memo(function Item({ item, options }: { item: DisplayItem; options: ViewOptions }) {
  const anchor = `item-${item.id}`;
  const link = options.itemUrl && <CopyButton text={options.itemUrl(item.id)} label="複製連結" />;
  switch (item.kind) {
    case "user":
      return (
        <section id={anchor} className="msg user" data-item={item.id}>
          <Header who="You" item={item} extra={<><CopyButton text={item.text} />{link}</>} />
          <div className="user-text">{item.text}</div>
          <Images images={item.images} />
        </section>
      );
    case "assistant": {
      const text = item.blocks.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n\n");
      return (
        <section id={anchor} className="msg assistant" data-item={item.id}>
          <Header
            who="Assistant"
            item={item}
            extra={
              <>
                {item.model && <span className="model">{item.model}</span>}
                {text && <CopyButton text={text} />}
                {link}
              </>
            }
          />
          <AssistantBody blocks={item.blocks} options={options} />
          {item.stopReason && (
            <div className="stop-note">
              {item.stopReason === "aborted" ? "已中止" : "錯誤"}
              {item.errorMessage ? `：${item.errorMessage}` : ""}
            </div>
          )}
        </section>
      );
    }
    case "bash":
      return (
        <section id={anchor} className="msg bash" data-item={item.id}>
          <Header who="Shell" item={item} extra={item.exitCode !== null && item.exitCode !== 0 ? <span className="tool-flag">exit {item.exitCode}</span> : null} />
          <pre className="bash-command">$ {item.command}</pre>
          {item.output && (
            <Collapsible summary={<span>輸出</span>} force={options.tools} onUserToggle={options.onToolToggle}>
              {() => (
                <>
                  <pre className="tool-output">{item.output}</pre>
                  {item.truncated && <div className="muted small">…輸出已截斷</div>}
                </>
              )}
            </Collapsible>
          )}
        </section>
      );
    case "custom":
      if (item.summary) {
        return (
          <section id={anchor} className="msg ext-command" data-item={item.id}>
            <Collapsible summary={<span className="ext-summary">{item.summary}<span className="time"> {formatTime(item.timestamp)}</span></span>}>
              {() => <pre className="tool-output">{item.text}</pre>}
            </Collapsible>
          </section>
        );
      }
      return (
        <section id={anchor} className="msg custom" data-item={item.id}>
          <Header who={item.customType} item={item} />
          <Markdown text={item.text} />
        </section>
      );
    case "compaction":
      return (
        <section id={anchor} className="marker" data-item={item.id}>
          <Collapsible
            summary={
              <span>
                上下文已壓縮{item.tokensBefore ? `（壓縮前約 ${Math.round(item.tokensBefore / 1000)}k tokens）` : ""} · 以上內容模型已看不到原文
                <span className="time"> {formatTime(item.timestamp)}</span>
              </span>
            }
          >
            {() => <Markdown text={item.summary || "_（無摘要）_"} />}
          </Collapsible>
        </section>
      );
    case "branchSummary":
      return (
        <section id={anchor} className="marker" data-item={item.id}>
          <Collapsible summary={<span>分支摘要（從其他分支切換過來）</span>}>{() => <Markdown text={item.summary || "_（無摘要）_"} />}</Collapsible>
        </section>
      );
    case "event":
      return (
        <div id={anchor} className="event" data-item={item.id}>
          {item.text}
        </div>
      );
  }
});

export function Conversation({ items, options }: { items: DisplayItem[]; options: ViewOptions }) {
  if (!items.length) return <div className="empty">這個分支沒有可顯示的訊息。</div>;
  return (
    <>
      {items.map((item) => (
        <Item key={item.id} item={item} options={options} />
      ))}
    </>
  );
}
