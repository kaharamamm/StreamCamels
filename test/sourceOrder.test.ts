import { describe, expect, it } from "vitest";
import { dropPosition, obsIndex } from "../panel/src/screens/stream/sourceOrder.js";

describe("dragging sources into order", () => {
  const tops = [0, 50, 100, 150];
  const heights = [50, 50, 50, 50];
  it("lands where the dragged row's middle is", () => {
    expect(dropPosition(tops, heights, 0, 0)).toBe(0);
    expect(dropPosition(tops, heights, 0, 30)).toBe(1);
    expect(dropPosition(tops, heights, 0, 160)).toBe(3);
    expect(dropPosition(tops, heights, 3, -140)).toBe(0);
    expect(dropPosition(tops, heights, 2, -20)).toBe(2);
    expect(dropPosition(tops, heights, 2, -30)).toBe(1);
  });
  it("turns the list's top-first places into OBS's bottom-first index", () => {
    expect(obsIndex(0, 4)).toBe(3);
    expect(obsIndex(3, 4)).toBe(0);
    expect(obsIndex(0, 1)).toBe(0);
  });
});
