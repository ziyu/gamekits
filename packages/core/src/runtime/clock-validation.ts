import { GameError } from "../errors/game-error";
import type { ClockRestoreInput } from "./clock-types";

export function assertClockRestoreInput(value: unknown): asserts value is ClockRestoreInput {
  if (!isRecord(value)) {
    throw new GameError("clock.invalid_snapshot", "Clock snapshot must be an object");
  }
  assertNonNegativeFinite(value.elapsed, "elapsed");
  if (!Number.isSafeInteger(value.ticks) || (value.ticks as number) < 0) {
    throw new GameError("clock.invalid_ticks", "Clock ticks must be a non-negative safe integer", {
      ticks: value.ticks
    });
  }
  if (value.delta !== undefined) assertNonNegativeFinite(value.delta, "delta");
  if (value.running !== undefined && typeof value.running !== "boolean") {
    throw new GameError("clock.invalid_running", "Clock running must be a boolean", {
      running: value.running
    });
  }
  if (value.timing === undefined) return;
  const timing = value.timing;
  if (!isRecord(timing) || (timing.mode !== "variable" && timing.mode !== "fixed")) {
    throw new GameError("clock.invalid_timing", "Clock timing must select variable or fixed mode");
  }
  assertNonNegativeFinite(timing.timeScale, "time_scale");
  if (timing.mode === "fixed") {
    assertPositiveFinite(timing.stepMs, "step");
    assertNonNegativeFinite(timing.accumulatorMs, "accumulator");
  }
}

export function assertNonNegativeFinite(value: unknown, field: string): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new GameError(
      `clock.invalid_${field}`,
      `Clock ${field} must be finite and non-negative`,
      {
        value
      }
    );
  }
}

export function assertPositiveFinite(value: unknown, field: string): asserts value is number {
  assertNonNegativeFinite(value, field);
  if (value === 0) {
    throw new GameError(`clock.invalid_${field}`, `Clock ${field} must be positive`, { value });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
