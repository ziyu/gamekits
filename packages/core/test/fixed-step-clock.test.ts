import { describe, expect, it } from "vitest";
import {
  Clock,
  GameError,
  type ClockOptions,
  type ClockRestoreInput,
  type ClockSnapshot
} from "../src/index";

function fixed(overrides: Partial<Extract<ClockOptions, { mode: "fixed" }>> = {}): Clock {
  return new Clock({ mode: "fixed", stepMs: 10, ...overrides });
}

describe("fixed-step clock", () => {
  it("preserves default variable clock shape and zero-delta ticks", () => {
    const clock = new Clock();
    expect(clock.tick(20)).toEqual({ elapsed: 0, delta: 0, ticks: 0, running: false });
    clock.start();
    expect(clock.tick(20)).toEqual({ elapsed: 20, delta: 20, ticks: 1, running: true });
    expect(clock.tick(0)).toEqual({ elapsed: 20, delta: 0, ticks: 2, running: true });
  });

  it("produces the same simulation steps for different host delta partitions", () => {
    const run = (deltas: number[]): { clock: ClockSnapshot; steps: number[][] } => {
      const clock = fixed();
      const steps: number[][] = [];
      clock.start();
      for (const delta of deltas) {
        clock.advance(delta, ({ delta, elapsed, ticks }) => steps.push([delta, elapsed, ticks]));
      }
      return { clock: clock.snapshot(), steps };
    };
    expect(run([3, 14, 8, 22])).toEqual(run([47]));
    expect(run([40, 7])).toEqual(run([47]));
    expect(run([47]).steps).toEqual([
      [10, 10, 1],
      [10, 20, 2],
      [10, 30, 3],
      [10, 40, 4]
    ]);
  });

  it("handles fractional millisecond steps at a whole-step boundary", () => {
    const whole = fixed({ stepMs: 1000 / 60, maxStepsPerTick: 100 });
    const partitioned = fixed({ stepMs: 1000 / 60 });
    whole.start();
    partitioned.start();
    whole.tick(1000);
    for (let index = 0; index < 60; index += 1) partitioned.tick(1000 / 60);
    expect(whole.snapshot().ticks).toBe(60);
    expect(whole.snapshot().elapsed).toBe(partitioned.snapshot().elapsed);
    const timing = whole.snapshot().timing;
    expect(timing).toMatchObject({ accumulatorMs: expect.any(Number) });
    expect(timing?.mode === "fixed" && timing.accumulatorMs).toBeCloseTo(0, 10);
  });

  it("retains every unprocessed millisecond when the step budget is exhausted", () => {
    const clock = fixed({ maxStepsPerTick: 2 });
    clock.start();
    expect(clock.tick(105)).toMatchObject({ elapsed: 20, ticks: 2, timing: { accumulatorMs: 85 } });
    expect(clock.tick(0)).toMatchObject({ elapsed: 40, ticks: 4, timing: { accumulatorMs: 65 } });
    for (let index = 0; index < 3; index += 1) clock.tick(0);
    expect(clock.snapshot()).toMatchObject({
      elapsed: 100,
      ticks: 10,
      timing: { accumulatorMs: 5 }
    });
    expect(clock.tick(0)).toMatchObject({
      elapsed: 100,
      ticks: 10,
      delta: 10,
      timing: { accumulatorMs: 5 }
    });
  });

  it("discards paused host time while retaining existing pending time", () => {
    const clock = fixed({ maxStepsPerTick: 1 });
    clock.start();
    clock.tick(25);
    clock.stop();
    expect(clock.tick(1000)).toMatchObject({ ticks: 1, delta: 0, timing: { accumulatorMs: 15 } });
    clock.start();
    expect(clock.tick(0)).toMatchObject({ ticks: 2, timing: { accumulatorMs: 5 } });
  });

  it("scales incoming time without rescaling pending time and freezes at zero scale", () => {
    const clock = fixed({ maxStepsPerTick: 1 });
    clock.start();
    clock.tick(25);
    clock.setTimeScale(0);
    expect(clock.tick(1000)).toMatchObject({
      ticks: 1,
      timing: { accumulatorMs: 15, timeScale: 0 }
    });
    clock.setTimeScale(0.5);
    expect(clock.tick(10)).toMatchObject({
      ticks: 2,
      timing: { accumulatorMs: 10, timeScale: 0.5 }
    });
    clock.setTimeScale(2);
    expect(clock.tick(5)).toMatchObject({ ticks: 3, timing: { accumulatorMs: 10, timeScale: 2 } });
  });

  it("single-steps exactly once while paused without spending pending time or applying scale", () => {
    const clock = fixed({ maxStepsPerTick: 1 });
    clock.start();
    clock.tick(25);
    expect(() => clock.step()).toThrow(GameError);
    clock.stop();
    clock.setTimeScale(0);
    const steps: ClockSnapshot[] = [];
    expect(clock.step((step) => steps.push(step))).toMatchObject({
      elapsed: 20,
      ticks: 2,
      delta: 10,
      running: false,
      timing: { accumulatorMs: 15, timeScale: 0 }
    });
    expect(steps).toHaveLength(1);
    expect(() => new Clock().step()).toThrow(GameError);
  });

  it("restores pending time and speed exactly through a JSON snapshot", () => {
    const original = fixed({ maxStepsPerTick: 2, timeScale: 0.5 });
    original.start();
    original.tick(110);
    original.setTimeScale(2);
    const saved = JSON.parse(JSON.stringify(original.snapshot())) as ClockSnapshot;
    const restored = fixed({ maxStepsPerTick: 2 });
    restored.restore(saved);
    expect(restored.snapshot()).toEqual(original.snapshot());
    for (const delta of [3, 0, 4, 100, 0]) {
      const originalSteps: ClockSnapshot[] = [];
      const restoredSteps: ClockSnapshot[] = [];
      original.advance(delta, (snapshot) => originalSteps.push(snapshot));
      restored.advance(delta, (snapshot) => restoredSteps.push(snapshot));
      expect(restoredSteps).toEqual(originalSteps);
      expect(restored.snapshot()).toEqual(original.snapshot());
    }
    // Catch-up budget is a host policy and can differ without invalidating a saved clock.
    expect(() => fixed({ maxStepsPerTick: 1 }).restore(saved)).not.toThrow();
  });

  it("uses zero pending time and unit speed for legacy saves", () => {
    const clock = fixed({ timeScale: 2 });
    clock.start();
    clock.tick(13);
    clock.setTimeScale(0.5);
    clock.restore({ elapsed: 100, ticks: 10, running: false });
    expect(clock.snapshot()).toMatchObject({
      delta: 0,
      elapsed: 100,
      ticks: 10,
      running: false,
      timing: { mode: "fixed", stepMs: 10, accumulatorMs: 0, timeScale: 1 }
    });
  });

  it("restores default variable snapshots exactly even when configured speeds differ", () => {
    const original = new Clock();
    original.start();
    original.tick(10);
    const restored = new Clock({ timeScale: 2 });
    restored.restore(original.snapshot());
    expect(restored.tick(20)).toEqual(original.tick(20));
  });

  it("isolates snapshot objects and resets all timing state to the configured defaults", () => {
    const clock = fixed({ timeScale: 2 });
    clock.start();
    clock.tick(13);
    const snapshot = clock.snapshot();
    if (snapshot.timing?.mode === "fixed") snapshot.timing.accumulatorMs = 999;
    expect(clock.snapshot().timing).toMatchObject({ accumulatorMs: 6 });
    clock.setTimeScale(0);
    clock.reset();
    expect(clock.snapshot()).toEqual({
      elapsed: 0,
      ticks: 0,
      delta: 0,
      running: false,
      timing: { mode: "fixed", stepMs: 10, timeScale: 2, accumulatorMs: 0 }
    });
  });

  it("stops a failed step after committing it and never automatically replays partial work", () => {
    const clock = fixed();
    const error = new Error("system failed after mutation");
    const ticks: number[] = [];
    clock.start();
    expect(() =>
      clock.advance(35, (snapshot) => {
        ticks.push(snapshot.ticks);
        if (snapshot.ticks === 2) throw error;
      })
    ).toThrow(error);
    expect(clock.snapshot()).toMatchObject({
      elapsed: 20,
      ticks: 2,
      running: false,
      timing: { accumulatorMs: 15 }
    });
    clock.advance(1000, (snapshot) => ticks.push(snapshot.ticks));
    expect(ticks).toEqual([1, 2]);
    clock.start();
    clock.advance(0, (snapshot) => ticks.push(snapshot.ticks));
    expect(ticks).toEqual([1, 2, 3]);
    expect(clock.snapshot().timing).toMatchObject({ accumulatorMs: 5 });
  });

  it("ends catch-up after the current callback requests stop", () => {
    const clock = fixed();
    clock.start();
    clock.advance(35, () => clock.stop());
    expect(clock.snapshot()).toMatchObject({
      ticks: 1,
      running: false,
      timing: { accumulatorMs: 25 }
    });
  });

  it("freezes catch-up at the step boundary when a callback selects zero speed", () => {
    const clock = fixed();
    clock.start();
    clock.advance(35, () => clock.setTimeScale(0));
    expect(clock.snapshot()).toMatchObject({
      ticks: 1,
      delta: 0,
      running: true,
      timing: { accumulatorMs: 25, timeScale: 0 }
    });
    clock.setTimeScale(1);
    expect(clock.tick(0)).toMatchObject({ ticks: 3, timing: { accumulatorMs: 5 } });
  });

  it("rejects reentrant advancement instead of duplicating a step", () => {
    const clock = fixed();
    clock.start();
    expect(() => clock.advance(35, () => clock.tick(10))).toThrow(GameError);
    expect(clock.snapshot()).toMatchObject({
      ticks: 1,
      running: false,
      timing: { accumulatorMs: 25 }
    });
  });

  it("cannot start the clock inside a paused single step", () => {
    const clock = fixed();
    expect(() => clock.step(() => clock.start())).toThrow(GameError);
    expect(clock.snapshot()).toMatchObject({ elapsed: 10, ticks: 1, running: false });
    clock.start();
    expect(clock.tick(10)).toMatchObject({ ticks: 2, running: true });
  });
});

describe("clock boundary validation", () => {
  it.each([-1, NaN, Infinity, -Infinity])(
    "rejects delta %s without mutating the clock",
    (delta) => {
      const clock = fixed();
      clock.start();
      clock.tick(15);
      const before = clock.snapshot();
      expect(() => clock.tick(delta)).toThrow(GameError);
      expect(clock.snapshot()).toEqual(before);
      expect(() => clock.setTimeScale(delta)).toThrow(GameError);
      expect(clock.snapshot()).toEqual(before);
    }
  );

  it.each([
    null,
    12,
    [],
    { mode: "unknown" },
    { timeScale: -1 },
    { timeScale: Infinity },
    { timeScale: null },
    { mode: "fixed", stepMs: 0 },
    { mode: "fixed", stepMs: NaN },
    { mode: "fixed", stepMs: -1 },
    { mode: "fixed", stepMs: 10, maxStepsPerTick: 0 },
    { mode: "fixed", stepMs: 10, maxStepsPerTick: 1.5 },
    { mode: "fixed", stepMs: 10, maxStepsPerTick: Infinity },
    { mode: "fixed", stepMs: 10, maxStepsPerTick: null }
  ])("rejects invalid clock configuration %j", (options) => {
    expect(() => new Clock(options as ClockOptions)).toThrow(GameError);
  });

  it.each([
    null,
    { elapsed: NaN, ticks: 1 },
    { elapsed: Infinity, ticks: 1 },
    { elapsed: 10, ticks: 0.5 },
    { elapsed: 10, ticks: Number.MAX_SAFE_INTEGER + 1 },
    { elapsed: 10, ticks: 1, delta: Infinity },
    { elapsed: 10, ticks: 1, running: "true" },
    { elapsed: 10, ticks: 1, timing: { mode: "other" } },
    {
      elapsed: 10,
      ticks: 1,
      timing: { mode: "fixed", stepMs: 10, timeScale: 1, accumulatorMs: -1 }
    },
    {
      elapsed: 10,
      ticks: 1,
      timing: { mode: "fixed", stepMs: 10, timeScale: NaN, accumulatorMs: 0 }
    },
    { elapsed: 10, ticks: 1, timing: { mode: "fixed", stepMs: 10, timeScale: 1 } }
  ])("rejects malformed restore atomically %j", (snapshot) => {
    const clock = fixed();
    clock.start();
    clock.tick(15);
    const before = clock.snapshot();
    expect(() => clock.restore(snapshot as ClockRestoreInput)).toThrow(GameError);
    expect(clock.snapshot()).toEqual(before);
  });

  it("rejects incompatible modes and fixed steps atomically", () => {
    const clock = fixed();
    const before = clock.snapshot();
    for (const other of [new Clock({ timeScale: 2 }), fixed({ stepMs: 20 })]) {
      expect(() => clock.restore(other.snapshot())).toThrow(GameError);
      expect(clock.snapshot()).toEqual(before);
    }
    expect(() => new Clock().restore(clock.snapshot())).toThrow(GameError);
  });

  it("prevents non-finite elapsed values and unsafe tick counts", () => {
    const clock = new Clock();
    clock.restore({ elapsed: Number.MAX_VALUE, ticks: 0, running: true });
    expect(() => clock.tick(Number.MAX_VALUE)).toThrow(GameError);
    expect(clock.snapshot()).toEqual({
      elapsed: Number.MAX_VALUE,
      ticks: 0,
      delta: 0,
      running: false
    });
    clock.restore({ elapsed: 0, ticks: Number.MAX_SAFE_INTEGER, running: true });
    expect(() => clock.tick(1)).toThrow(GameError);
    expect(clock.snapshot()).toEqual({
      elapsed: 0,
      ticks: Number.MAX_SAFE_INTEGER,
      delta: 0,
      running: false
    });
  });
});
