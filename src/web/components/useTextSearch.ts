import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/**
 * In-page search over the rendered conversation using the CSS Custom
 * Highlight API (no DOM mutation, works across Markdown output). Collapsed
 * tool output is not rendered and therefore not searched.
 */
const MAX_MATCHES = 5000;

type HighlightRegistry = { set(name: string, h: unknown): void; delete(name: string): void };
type HighlightCtor = new (...ranges: Range[]) => unknown;

function registry(): { reg: HighlightRegistry; Highlight: HighlightCtor } | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS;
  const Highlight = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  return css?.highlights && Highlight ? { reg: css.highlights, Highlight } : null;
}

function collectRanges(root: HTMLElement, query: string): Range[] {
  const needle = query.toLowerCase();
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest("button, .copy-btn") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let node = walker.nextNode(); node && ranges.length < MAX_MATCHES; node = walker.nextNode()) {
    const text = (node.nodeValue ?? "").toLowerCase();
    let from = 0;
    for (let at = text.indexOf(needle, from); at !== -1 && ranges.length < MAX_MATCHES; at = text.indexOf(needle, from)) {
      const r = document.createRange();
      r.setStart(node, at);
      r.setEnd(node, at + needle.length);
      ranges.push(r);
      from = at + needle.length;
    }
  }
  return ranges;
}

export function useTextSearch(rootRef: RefObject<HTMLElement | null>, query: string, contentKey: unknown) {
  const [count, setCount] = useState(0);
  /** Index of the selected match, -1 when none is selected yet. */
  const [current, setCurrent] = useState(-1);
  const ranges = useRef<Range[]>([]);

  useEffect(() => {
    const root = rootRef.current;
    const hl = registry();
    const q = query.trim();
    // Debounce: let React finish rendering and avoid work on every keystroke.
    const timer = setTimeout(() => {
      ranges.current = root && q ? collectRanges(root, q) : [];
      setCount(ranges.current.length);
      setCurrent(-1);
      if (hl) {
        if (ranges.current.length) hl.reg.set("search", new hl.Highlight(...ranges.current));
        else hl.reg.delete("search");
        hl.reg.delete("search-current");
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [rootRef, query, contentKey]);

  useEffect(
    () => () => {
      const hl = registry();
      hl?.reg.delete("search");
      hl?.reg.delete("search-current");
    },
    [],
  );

  const goTo = useCallback((i: number) => {
    const list = ranges.current;
    if (!list.length) return;
    const n = ((i % list.length) + list.length) % list.length;
    setCurrent(n);
    const range = list[n];
    const hl = registry();
    if (hl) hl.reg.set("search-current", new hl.Highlight(range));
    range.startContainer.parentElement?.scrollIntoView({ block: "center" });
  }, []);

  return {
    count,
    current,
    next: () => goTo(current + 1),
    prev: () => goTo(current < 0 ? count - 1 : current - 1),
  };
}
