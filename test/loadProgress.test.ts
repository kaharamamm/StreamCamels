import { describe, expect, it } from "vitest";
import { FIRST_TIMES, LOAD_STEPS, LoadProgress, usableTimes } from "../desktop/loadProgress.js";

/** The loading screen's bar: the step it is on and how long steps took at the last start. */
describe("the loading bar's steps", () => {
  const clock = () => {
    let t = 1000;
    return { now: () => t, add: (ms: number) => (t += ms) };
  };

  it("goes through the app's and CamelBot's steps and times them for the next start", () => {
    const c = clock();
    const p = new LoadProgress([...FIRST_TIMES], c.now);
    expect(p.state()).toMatchObject({ text: "Opening your data", index: 0, count: 4, elapsed: 0 });
    c.add(200);
    p.set("Starting CamelBot");
    c.add(5000);
    expect(p.state()).toMatchObject({ index: 1, elapsed: 5000 });
    p.set("Connecting to Kick");
    c.add(300);
    p.set("Opening the panel");
    c.add(100);
    expect(p.finish()).toEqual([200, 5000, 300, 100]);
    expect(p.state().times).toEqual([200, 5000, 300, 100]);
  });

  it("never goes back, and another line only changes the words", () => {
    const c = clock();
    const p = new LoadProgress([...FIRST_TIMES], c.now);
    p.set("Connecting to Kick");
    p.set("Starting CamelBot");
    expect(p.state()).toMatchObject({ text: "Starting CamelBot", index: 2 });
    p.set("Loading Dota knowledge");
    expect(p.state()).toMatchObject({ text: "Loading Dota knowledge", index: 2 });
  });

  it("gives skipped steps almost no time, and does not time a channel change", () => {
    const c = clock();
    const skipped = new LoadProgress([...FIRST_TIMES], c.now);
    skipped.set("Opening the panel");
    c.add(50);
    expect(skipped.finish()).toEqual([1, 1, 1, 50]);

    const change = new LoadProgress([...FIRST_TIMES], c.now);
    change.begin("Changing the channel");
    for (const s of LOAD_STEPS.slice(1)) {
      c.add(100);
      change.set(s);
    }
    expect(change.state()).toMatchObject({ index: 3 });
    expect(change.finish()).toBeNull();
    expect(change.state().times).toEqual(FIRST_TIMES);
  });

  it("starts again from the first step", () => {
    const c = clock();
    const p = new LoadProgress([...FIRST_TIMES], c.now);
    p.set("Opening the panel");
    p.begin();
    expect(p.state()).toMatchObject({ text: "Opening your data", index: 0, elapsed: 0 });
    expect(p.finish()).toBeNull();
  });

  it("uses remembered times only when they make sense", () => {
    expect(usableTimes([200, 5000, 300, 100])).toEqual([200, 5000, 300, 100]);
    expect(usableTimes([200, 5000, 300])).toEqual(FIRST_TIMES);
    expect(usableTimes([200, 0, 300, 100])).toEqual(FIRST_TIMES);
    expect(usableTimes(["200", 5000, 300, 100])).toEqual(FIRST_TIMES);
    expect(usableTimes(undefined)).toEqual(FIRST_TIMES);
    expect(usableTimes([200, 999_999, 300, 100])).toEqual([200, 120_000, 300, 100]);
  });
});
