import { useCallback, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

export type Side = "left" | "right";

export const PANEL_DEFAULTS: Record<Side, number> = { left: 300, right: 260 };
export const PANEL_MIN = 200;
export const PANEL_MAX = 640;
/** The reading area in the middle never gets narrower than this. */
export const MAIN_MIN = 420;
const KEY = "pi-viewer-panels";
const STEP = 16;

/** Clamp a panel width so both panels and the main area still fit. */
export function clampPanel(width: number, layoutWidth: number, otherPanel: number): number {
  const max = Math.max(PANEL_MIN, Math.min(PANEL_MAX, layoutWidth - otherPanel - MAIN_MIN));
  return Math.round(Math.min(max, Math.max(PANEL_MIN, width)));
}

function load(): Record<Side, number> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Record<Side, unknown>>;
    const pick = (side: Side) => (typeof v[side] === "number" ? Math.min(PANEL_MAX, Math.max(PANEL_MIN, v[side] as number)) : PANEL_DEFAULTS[side]);
    return { left: pick("left"), right: pick("right") };
  } catch {
    return { ...PANEL_DEFAULTS };
  }
}

/**
 * Resizable side panels. `startDrag` / `onKey` are meant for the separator
 * handles; `hasRight` says whether the right panel is currently shown.
 */
export function usePanelWidths(layoutRef: { current: HTMLElement | null }, hasRight: boolean) {
  const [widths, setWidths] = useState<Record<Side, number>>(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(widths));
    } catch {
      // storage disabled
    }
  }, [widths]);

  const set = useCallback(
    (side: Side, width: number) =>
      setWidths((w) => {
        const layout = layoutRef.current?.getBoundingClientRect().width ?? window.innerWidth;
        const other = side === "left" ? (hasRight ? w.right : 0) : w.left;
        return { ...w, [side]: clampPanel(width, layout, other) };
      }),
    [layoutRef, hasRight],
  );

  const startDrag = (side: Side) => (e: ReactPointerEvent<HTMLDivElement>) => {
    const layout = layoutRef.current;
    if (!layout || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add("resizing");
    const rect = layout.getBoundingClientRect();
    const move = (ev: PointerEvent) => set(side, side === "left" ? ev.clientX - rect.left : rect.right - ev.clientX);
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing");
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  const onKey = (side: Side) => (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // Arrow keys move the separator: for the right panel, moving left widens it.
    const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    set(side, widths[side] + (side === "left" ? dir : -dir) * STEP);
  };

  const reset = (side: Side) => set(side, PANEL_DEFAULTS[side]);

  return { widths, startDrag, onKey, reset };
}
