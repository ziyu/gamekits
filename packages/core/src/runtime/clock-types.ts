export type ClockOptions =
  | {
      mode?: "variable" | undefined;
      timeScale?: number | undefined;
    }
  | {
      mode: "fixed";
      /** Simulation milliseconds consumed by each step. */
      stepMs: number;
      /** Per-call work budget; excess time remains in the accumulator. Defaults to 8. */
      maxStepsPerTick?: number | undefined;
      timeScale?: number | undefined;
    };

export type ClockTimingSnapshot =
  | { mode: "variable"; timeScale: number }
  | { mode: "fixed"; stepMs: number; timeScale: number; accumulatorMs: number };

export type ClockSnapshot = {
  elapsed: number;
  delta: number;
  ticks: number;
  running: boolean;
  /** Omitted for the default, unscaled variable clock to preserve its snapshot shape. */
  timing?: ClockTimingSnapshot | undefined;
};

export type ClockRestoreInput = {
  elapsed: number;
  ticks: number;
  delta?: number | undefined;
  running?: boolean | undefined;
  timing?: ClockTimingSnapshot | undefined;
};

export type ClockStep = (snapshot: ClockSnapshot) => void;
