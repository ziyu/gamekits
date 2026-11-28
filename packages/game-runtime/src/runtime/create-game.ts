import {
  Clock,
  Registry,
  createSeededRng,
  type ClockSnapshot,
  type GameModule,
  type GameModuleInstallResult
} from "@gamekits/core";
import { runSystems } from "./run-systems";
import { createSystemRegistry } from "./system-registry";
import type {
  CreateGameConfig,
  GameInstallContext,
  GameRuntime,
  GameRuntimeProfiler
} from "./types";

export function createGame(config: CreateGameConfig): GameRuntime {
  const clock = new Clock(config.timing);
  const rng = createSeededRng(config.seed);
  const systemRegistry = createSystemRegistry();
  const installedModules = new Registry<GameModule<GameInstallContext>>();
  const cleanups: Array<() => void> = [];
  let profiler: GameRuntimeProfiler | undefined = config.profiler;
  let disposed = false;
  const runStep = (snapshot: ClockSnapshot): void => {
    runSystems(systemRegistry.values(), config.world, snapshot, profiler, config.onProfilerError);
  };

  const installContext: GameInstallContext = {
    world: config.world,
    eventBus: config.eventBus,
    rng,
    systems: systemRegistry
  };

  try {
    for (const module of config.modules) {
      installedModules.register(module.id, module);
      const cleanup = toModuleCleanup(module.install(installContext));
      if (cleanup) cleanups.push(cleanup);
      config.eventBus.emit("runtime.module_installed", { moduleId: module.id }, "game-runtime");
    }
  } catch (error) {
    const errors: unknown[] = [error];
    for (const cleanup of [...cleanups].reverse()) {
      try {
        cleanup();
      } catch (cleanupError) {
        errors.push(cleanupError);
      }
    }
    if (errors.length > 1)
      throw new AggregateError(errors, "Module installation and cleanup failed");
    throw error;
  }

  return {
    world: config.world,
    eventBus: config.eventBus,
    rng,
    clock,
    systems: systemRegistry,
    modules: installedModules.values(),
    start() {
      if (disposed) {
        return;
      }

      if (clock.snapshot().running) {
        return;
      }

      clock.start();
      config.eventBus.emit("runtime.started", { seed: config.seed }, "game-runtime");
    },
    stop() {
      if (disposed) {
        return;
      }

      if (!clock.snapshot().running) {
        return;
      }

      clock.stop();
      config.eventBus.emit("runtime.stopped", {}, "game-runtime");
    },
    tick(delta) {
      if (disposed) {
        return;
      }

      clock.advance(delta, runStep);
    },
    step() {
      if (disposed) return;
      clock.step(runStep);
    },
    setProfiler(nextProfiler) {
      profiler = nextProfiler;
    },
    dispose() {
      if (disposed) {
        return;
      }

      disposed = true;
      const errors: unknown[] = [];
      const attempt = (operation: () => void): void => {
        try {
          operation();
        } catch (error) {
          errors.push(error);
        }
      };
      if (clock.snapshot().running) {
        clock.stop();
        attempt(() => config.eventBus.emit("runtime.stopped", {}, "game-runtime"));
      }
      for (const cleanup of [...cleanups].reverse()) attempt(cleanup);
      cleanups.length = 0;
      attempt(() => config.eventBus.emit("runtime.disposed", {}, "game-runtime"));
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, "Game runtime cleanup failed");
    },
    isRunning() {
      return !disposed && clock.snapshot().running;
    }
  };
}

function toModuleCleanup(result: GameModuleInstallResult): (() => void) | undefined {
  if (typeof result === "function") {
    return result;
  }

  if (result && typeof result.dispose === "function") {
    return () => result.dispose();
  }

  return undefined;
}
