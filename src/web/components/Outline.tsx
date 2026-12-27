import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { DisplayItem } from "../../core/types";
import { firstLine } from "../format";

export function scrollToItem(id: string) {
  document.getElementById(`item-${id}`)?.scrollIntoView({ block: "start" });
}

/** User questions on the current branch, with a scroll spy. */
export function Outline({ items, scrollRef }: { items: DisplayItem[]; scrollRef: RefObject<HTMLElement | null> }) {
  // User questions plus /doc and /inbox commands (also user-initiated).
  const questions = useMemo(
    () =>
      items.flatMap((i) => {
        if (i.kind === "user") return [{ id: i.id, text: firstLine(i.text, 70) || "（圖片或空白訊息）" }];
        if (i.kind === "custom" && i.summary) return [{ id: i.id, text: i.summary }];
        return [];
      }),
    [items],
  );
  const [active, setActive] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !questions.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const box = el.getBoundingClientRect();
      // At the very end, later questions can never reach the top line;
      // use the last question that is on screen instead.
      const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
      const line = atEnd ? box.bottom - 40 : box.top + 96;
      let current = questions[0].id;
      for (const q of questions) {
        const node = document.getElementById(`item-${q.id}`);
        if (!node) continue;
        if (node.getBoundingClientRect().top <= line) current = q.id;
        else break;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [questions, scrollRef]);

  // Keep the active entry visible in the outline itself.
  useEffect(() => {
    listRef.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <div className="outline">
      <div className="panel-title">
        問題目錄 <span className="count">{questions.length}</span>
      </div>
      {questions.length === 0 ? (
        <div className="empty small">沒有使用者訊息</div>
      ) : (
        <ol ref={listRef}>
          {questions.map((q, i) => (
            <li key={q.id}>
              <button type="button" className={q.id === active ? "active" : ""} onClick={() => scrollToItem(q.id)} title={q.text}>
                <span className="num">{String(i + 1).padStart(2, "0")}</span>
                <span className="text">{q.text}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
