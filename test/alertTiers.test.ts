import { describe, expect, it } from "vitest";
import { lookFor, type AlertTier } from "../panel/src/overlay/tiers.js";

const tier = (over: Partial<AlertTier>): AlertTier => ({
  from: 0,
  big: false,
  label: null,
  title: null,
  line: null,
  motion: null,
  place: null,
  size: null,
  seconds: null,
  color: null,
  customColor: "#ffffff",
  media: null,
  sound: null,
  volume: null,
  ...over,
});
const alert = (over: { type?: string; amount?: number | null; big?: boolean }) => ({ type: "donation", amount: 10, ...over });

describe("lookFor", () => {
  const kinds = {
    donation: [
      tier({ motion: "drop", label: "BAĞIŞ" }),
      tier({ from: 50, motion: "slam" }),
      tier({ from: 200, media: { file: "media-1.gif", place: "screen" } }),
      tier({ big: true, sound: "builtin:donation_big" }),
    ],
  };

  it("plays the first tier below every amount, and the design's own look with no tiers", () => {
    expect(lookFor(alert({ amount: 10 }), kinds, 100)).toMatchObject({ motion: "drop", label: "BAĞIŞ", media: null, sound: null });
    expect(lookFor(alert({ type: "follow", amount: null }), kinds)).toMatchObject({ motion: null, label: null });
  });

  it("plays the highest tier reached, keeping what it leaves unset from the first", () => {
    expect(lookFor(alert({ amount: 60 }), kinds, 100)).toMatchObject({ motion: "slam", label: "BAĞIŞ", sound: null });
    // 250: the 200 tier's picture; its motion is unset, so the first tier's, not the 50 tier's.
    expect(lookFor(alert({ amount: 250 }), kinds, 1000)).toMatchObject({ motion: "drop", media: { file: "media-1.gif", place: "screen" } });
  });

  it("puts the big tier at the big amount among the others", () => {
    expect(lookFor(alert({ amount: 120, big: true }), kinds, 100)).toMatchObject({ sound: "builtin:donation_big", motion: "drop" });
    expect(lookFor(alert({ amount: 250, big: true }), kinds, 100)).toMatchObject({ media: { file: "media-1.gif" }, sound: null });
    // A donation converted from another currency can be big below the number shown: the big tier still plays.
    expect(lookFor(alert({ amount: 80, big: true }), kinds, 100)).toMatchObject({ sound: "builtin:donation_big" });
    // No big amount set: the big tier never plays on its own.
    expect(lookFor(alert({ amount: 120 }), kinds, 0)).toMatchObject({ motion: "slam", sound: null });
  });
});
