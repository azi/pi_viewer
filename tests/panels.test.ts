import { describe, expect, it } from "vitest";
import { clampPanel, MAIN_MIN, PANEL_MAX, PANEL_MIN } from "../src/web/usePanelWidths.js";

describe("clampPanel", () => {
  it("keeps panels between the min and max width", () => {
    expect(clampPanel(50, 1600, 260)).toBe(PANEL_MIN);
    expect(clampPanel(2000, 3000, 260)).toBe(PANEL_MAX);
    expect(clampPanel(357.6, 1600, 260)).toBe(358);
  });

  it("always leaves room for the reading area", () => {
    // 1200 - 300 (other panel) - 420 = 480 max
    expect(clampPanel(600, 1200, 300)).toBe(1200 - 300 - MAIN_MIN);
  });

  it("never goes below the minimum, even on a tiny window", () => {
    expect(clampPanel(400, 700, 300)).toBe(PANEL_MIN);
  });
});
