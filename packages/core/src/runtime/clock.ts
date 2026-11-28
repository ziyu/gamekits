import { GameError } from "../errors/game-error";
import type { ClockOptions, ClockRestoreInput, ClockSnapshot, ClockStep } from "./clock-types";
import {
  assertClockRestoreInput,
  assertNonNegativeFinite,
  assertPositiveFinite
} from "./clock-validation";

export type { ClockRestoreInput, ClockSnapshot } from "./clock-types";

export class Clock {
  private elapsedValue = 0;
  private deltaValue = 0;
  private ticksValue = 0;
  private runningValue = false;
  private accumulatorValue = 0;
  private timeScaleValue: number;
  private readonly initialTimeScale: number;
  private readonly stepMs: number | undefined;
  private readonly maxStepsPerTick: number;
  private advancing = false;
  private singleStepping = false;

  constructor(options: ClockOptions = {}) {
    if (
      typeof options !== "object" ||
      options === null ||
      Array.isArray(options) ||
      (options.mode !== undefined && options.mode !== "variable" && options.mode !== "fixed")
    ) {
      throw new GameError(
        "clock.invalid_options",
        "Clock options must select variable or fixed mode"
      );
    }
    const timeScale = options.timeScale === undefined ? 1 : options.timeScale;
    assertNonNegativeFinite(timeScale, "time_scale");
    this.initialTimeScale = timeScale;
    this.timeScaleValue = timeScale;
    if (options.mode === "fixed") {
      assertPositiveFinite(options.stepMs, "step");
      const maxSteps = options.maxStepsPerTick === undefined ? 8 : options.maxStepsPerTick;
      if (!Number.isSafeInteger(maxSteps) || maxSteps <= 0) {
        throw new GameError(
          "clock.invalid_step_budget",
          "Clock step budget must be a positive safe integer",
          {
            maxStepsPerTick: maxSteps
          }
        );
      }
      this.stepMs = options.stepMs;
      this.maxStepsPerTick = maxSteps;
    } else {
      this.maxStepsPerTick = 1;
    }
  }

  start(): void {
    if (this.singleStepping) {
      throw new GameError(
        "clock.invalid_step_state",
        "Clock cannot start during a paused single step"
      );
    }
    this.runningValue = true;
  }

  stop(): void {
    this.runningValue = false;
    this.deltaValue = 0;
  }

  reset(): void {
    this.assertIdle("reset");
    this.elapsedValue = 0;
    this.deltaValue = 0;
    this.ticksValue = 0;
    this.runningValue = false;
    this.accumulatorValue = 0;
    this.timeScaleValue = this.initialTimeScale;
  }

  restore(snapshot: ClockRestoreInput): void {
    this.assertIdle("restore");
    assertClockRestoreInput(snapshot);
    const timing = snapshot.timing;
    if (
      timing !== undefined &&
      ((timing.mode === "fixed" && timing.stepMs !== this.stepMs) ||
        (timing.mode === "variable" && this.stepMs !== undefined))
    ) {
      throw new GameError(
        "clock.incompatible_timing",
        "Clock restore requires the same timing mode and step",
        {
          expectedStepMs: this.stepMs,
          timing
        }
      );
    }

    this.elapsedValue = snapshot.elapsed;
    this.ticksValue = snapshot.ticks;
    this.deltaValue = snapshot.delta ?? 0;
    this.runningValue = snapshot.running ?? this.runningValue;
    this.accumulatorValue = timing?.mode === "fixed" ? timing.accumulatorMs : 0;
    this.timeScaleValue = timing?.timeScale ?? 1;
  }

  setTimeScale(timeScale: number): void {
    assertNonNegativeFinite(timeScale, "time_scale");
    this.timeScaleValue = timeScale;
    if (timeScale === 0) this.deltaValue = 0;
  }

  tick(delta: number): ClockSnapshot {
    return this.advance(delta);
  }

  /** Consumes host milliseconds, invoking onStep once for each committed simulation step. */
  advance(delta: number, onStep?: ClockStep): ClockSnapshot {
    this.assertIdle("advance");
    assertNonNegativeFinite(delta, "delta");
    if (!this.runningValue || this.timeScaleValue === 0) {
      this.deltaValue = 0;
      return this.snapshot();
    }

    const scaledDelta = delta * this.timeScaleValue;
    assertNonNegativeFinite(scaledDelta, "delta");
    const accumulated = this.accumulatorValue + scaledDelta;
    if (
      !Number.isFinite(accumulated) ||
      (scaledDelta > 0 && accumulated === this.accumulatorValue)
    ) {
      throw new GameError("clock.overflow", "Clock accumulator overflow", { delta, scaledDelta });
    }
    this.advancing = true;
    try {
      if (this.stepMs === undefined) {
        this.commitStep(scaledDelta, onStep);
      } else {
        this.accumulatorValue = accumulated;
        for (
          let index = 0;
          index < this.maxStepsPerTick && this.runningValue && this.timeScaleValue !== 0;
          index += 1
        ) {
          const remainder = this.accumulatorValue - this.stepMs;
          // A few ulps of rounding must not turn one complete step into a deferred step.
          const tolerance = Number.EPSILON * Math.max(this.accumulatorValue, this.stepMs) * 4;
          if (remainder < -tolerance) break;
          if (remainder === this.accumulatorValue) {
            throw new GameError(
              "clock.overflow",
              "Clock step is smaller than accumulator precision"
            );
          }
          this.commitStep(this.stepMs, onStep, Math.max(0, remainder));
        }
      }
      return this.snapshot();
    } catch (error) {
      // A callback may already have changed its world. Consume that step and stop; never replay it.
      this.stop();
      throw error;
    } finally {
      this.advancing = false;
    }
  }

  /** Executes one fixed step while paused, without consuming pending host time or applying scale. */
  step(onStep?: ClockStep): ClockSnapshot {
    this.assertIdle("step");
    if (this.stepMs === undefined || this.runningValue) {
      throw new GameError(
        "clock.invalid_step_state",
        "Single stepping requires a stopped fixed clock"
      );
    }
    this.advancing = true;
    this.singleStepping = true;
    try {
      this.commitStep(this.stepMs, onStep);
      return this.snapshot();
    } catch (error) {
      this.stop();
      throw error;
    } finally {
      this.advancing = false;
      this.singleStepping = false;
    }
  }

  private commitStep(delta: number, onStep?: ClockStep, accumulator?: number): void {
    const elapsed = this.elapsedValue + delta;
    const ticks = this.ticksValue + 1;
    if (
      !Number.isFinite(elapsed) ||
      !Number.isSafeInteger(ticks) ||
      (delta > 0 && elapsed === this.elapsedValue)
    ) {
      throw new GameError("clock.overflow", "Clock elapsed or tick count overflow", {
        elapsed,
        ticks
      });
    }

    this.deltaValue = delta;
    this.elapsedValue = elapsed;
    this.ticksValue = ticks;
    if (accumulator !== undefined) this.accumulatorValue = accumulator;
    onStep?.(this.snapshot());
  }

  private assertIdle(operation: string): void {
    if (this.advancing) {
      throw new GameError(
        "clock.reentrant_advance",
        "Clock cannot be advanced, reset or restored during a step",
        {
          operation
        }
      );
    }
  }

  snapshot(): ClockSnapshot {
    return {
      elapsed: this.elapsedValue,
      delta: this.deltaValue,
      ticks: this.ticksValue,
      running: this.runningValue,
      ...(this.stepMs !== undefined
        ? {
            timing: {
              mode: "fixed" as const,
              stepMs: this.stepMs,
              timeScale: this.timeScaleValue,
              accumulatorMs: this.accumulatorValue
            }
          }
        : this.timeScaleValue !== 1
          ? { timing: { mode: "variable" as const, timeScale: this.timeScaleValue } }
          : {})
    };
  }
}
