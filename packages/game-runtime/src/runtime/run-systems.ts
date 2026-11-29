import type { ClockSnapshot } from "@gamekits/core";
import type { GameWorld, WorldSystem } from "@gamekits/world";
import type { GameRuntimeProfiler } from "./types";

export function runSystems(
  systems: WorldSystem[],
  world: GameWorld,
  snapshot: ClockSnapshot,
  profiler: GameRuntimeProfiler | undefined,
  onProfilerError: ((error: unknown) => void) | undefined
): void {
  const context = {
    world,
    delta: snapshot.delta,
    elapsed: snapshot.elapsed,
    tick: snapshot.ticks
  };
  if (!profiler) {
    for (const system of systems) system.update({ ...context });
    return;
  }

  const frameHandle = observe(
    () =>
      profiler.startFrame?.({
        tick: snapshot.ticks,
        deltaMs: snapshot.delta,
        timestamp: snapshot.elapsed
      }),
    onProfilerError
  );
  try {
    for (const system of systems) {
      const startedAt = Date.now();
      const spanHandle = observe(
        () =>
          profiler.beginSystem?.({
            systemId: system.id,
            tick: snapshot.ticks,
            ...(frameHandle === undefined ? {} : { frameId: frameHandle.id }),
            startedAt
          }),
        onProfilerError
      );
      try {
        system.update({ ...context });
      } catch (error) {
        if (spanHandle) {
          observe(
            () =>
              profiler.endSystem?.(spanHandle, {
                durationMs: Math.max(0, Date.now() - startedAt),
                error
              }),
            onProfilerError
          );
        }
        throw error;
      }
      if (spanHandle) {
        observe(
          () =>
            profiler.endSystem?.(spanHandle, { durationMs: Math.max(0, Date.now() - startedAt) }),
          onProfilerError
        );
      }
    }
  } finally {
    if (frameHandle) observe(() => profiler.endFrame?.(frameHandle), onProfilerError);
  }
}

function observe<T>(
  operation: () => T,
  onError: ((error: unknown) => void) | undefined
): T | undefined {
  try {
    return operation();
  } catch (error) {
    try {
      onError?.(error);
    } catch {
      // Diagnostic reporting must not alter simulation results or mask a system failure.
    }
    return undefined;
  }
}
