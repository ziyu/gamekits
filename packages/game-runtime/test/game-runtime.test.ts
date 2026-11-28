import { defineGameModule, GameError } from "@gamekits/core";
import { createEventBus } from "@gamekits/event-bus";
import { defineComponent, type GameWorld, type WorldSystemContext } from "@gamekits/world";
import { describe, expect, it, vi } from "vitest";
import {
  createGame,
  type CreateGameConfig,
  type GameInstallContext,
  type GameRuntimeProfiler
} from "../src/index";

const Counter = defineComponent({
  id: "test.counter",
  create: (data?: Partial<{ value: number }>) => ({ value: data?.value ?? 0 })
});

function createMemoryWorld(): GameWorld {
  let nextId = 0;
  const componentsByEntity = new Map<string, Map<string, unknown>>();

  return {
    spawn() {
      const id = `entity-${nextId}`;
      nextId += 1;
      componentsByEntity.set(id, new Map());
      return id;
    },
    despawn(entity) {
      componentsByEntity.delete(String(entity));
    },
    has(entity) {
      return componentsByEntity.has(String(entity));
    },
    add(entity, component, data) {
      componentsByEntity.get(String(entity))?.set(component.id, component.create(data));
    },
    get(entity, component) {
      return componentsByEntity.get(String(entity))?.get(component.id) as any;
    },
    set(entity, component, data) {
      const current = this.get(entity, component);
      if (current) {
        Object.assign(current, data);
      }
    },
    remove(entity, component) {
      componentsByEntity.get(String(entity))?.delete(component.id);
    },
    query(components = []) {
      return [...componentsByEntity.entries()]
        .filter(([, entityComponents]) =>
          components.every((component) => entityComponents.has(component.id))
        )
        .map(([entity]) => entity);
    },
    count() {
      return componentsByEntity.size;
    }
  };
}

describe("createGame", () => {
  it("installs modules once and runs systems in registration order", () => {
    const world = createMemoryWorld();
    const eventBus = createEventBus({ clock: () => 0 });
    const calls: string[] = [];
    const entity = world.spawn();
    world.add(entity, Counter, { value: 0 });

    const module = defineGameModule<GameInstallContext>({
      id: "test.module",
      install(ctx) {
        calls.push("install");
        ctx.systems.register({
          id: "a",
          update() {
            calls.push("a");
          }
        });
        ctx.systems.register({
          id: "b",
          update() {
            calls.push("b");
          }
        });
      }
    });

    const runtime = createGame({ modules: [module], world, eventBus, seed: "seed" });
    runtime.start();
    runtime.tick(16);
    runtime.tick(16);

    expect(calls).toEqual(["install", "a", "b", "a", "b"]);
  });

  it("does not update systems while stopped", () => {
    const world = createMemoryWorld();
    const eventBus = createEventBus({ clock: () => 0 });
    let updates = 0;

    const module = defineGameModule<GameInstallContext>({
      id: "test.module",
      install(ctx) {
        ctx.systems.register({
          id: "counter",
          update() {
            updates += 1;
          }
        });
      }
    });

    const runtime = createGame({ modules: [module], world, eventBus, seed: "seed" });
    runtime.tick(16);
    runtime.start();
    runtime.tick(16);
    runtime.stop();
    runtime.tick(16);

    expect(updates).toBe(1);
  });

  it("runs module cleanup in reverse install order on dispose", () => {
    const world = createMemoryWorld();
    const eventBus = createEventBus({ clock: () => 0 });
    const calls: string[] = [];

    const first = defineGameModule<GameInstallContext>({
      id: "first",
      install() {
        calls.push("first.install");
        return () => {
          calls.push("first.cleanup");
        };
      }
    });
    const second = defineGameModule<GameInstallContext>({
      id: "second",
      install() {
        calls.push("second.install");
        return {
          dispose() {
            calls.push("second.dispose");
          }
        };
      }
    });

    const runtime = createGame({ modules: [first, second], world, eventBus, seed: "seed" });
    runtime.dispose();
    runtime.dispose();

    expect(calls).toEqual(["first.install", "second.install", "second.dispose", "first.cleanup"]);
  });

  it("does not run module cleanup on stop", () => {
    const world = createMemoryWorld();
    const eventBus = createEventBus({ clock: () => 0 });
    const calls: string[] = [];
    const module = defineGameModule<GameInstallContext>({
      id: "cleanup.module",
      install() {
        return () => {
          calls.push("cleanup");
        };
      }
    });

    const runtime = createGame({ modules: [module], world, eventBus, seed: "seed" });
    runtime.start();
    runtime.stop();

    expect(calls).toEqual([]);

    runtime.dispose();

    expect(calls).toEqual(["cleanup"]);
  });
});

describe("runtime failure cleanup", () => {
  it("releases previous module subscriptions when installation fails", () => {
    const eventBus = createEventBus();
    const calls: string[] = [];
    expect(() =>
      createGame({
        world: createMemoryWorld(),
        eventBus,
        seed: "seed",
        modules: [
          { id: "a", install: (ctx) => ctx.eventBus.on("test", () => calls.push("leaked")) },
          {
            id: "b",
            install: () => {
              throw new Error("install failed");
            }
          }
        ]
      })
    ).toThrow("install failed");
    eventBus.emit("test", {});
    expect(calls).toEqual([]);
  });

  it("attempts all cleanups even when stopped listeners and module disposal throw", () => {
    const calls: string[] = [];
    const eventBus = createEventBus();
    eventBus.on("runtime.stopped", () => {
      throw new Error("listener failed");
    });
    const runtime = createGame({
      world: createMemoryWorld(),
      eventBus,
      seed: "seed",
      modules: ["a", "b", "c"].map((id) => ({
        id,
        install: () => () => {
          calls.push(id);
          if (id === "b") throw new Error("cleanup failed");
        }
      }))
    });
    runtime.start();
    expect(() => runtime.dispose()).toThrow(AggregateError);
    expect(calls).toEqual(["c", "b", "a"]);
    expect(runtime.isRunning()).toBe(false);
    runtime.dispose();
    expect(calls).toHaveLength(3);
  });
});

function createFixedRuntime(options: Partial<CreateGameConfig> = {}) {
  return createGame({
    world: createMemoryWorld(),
    eventBus: createEventBus({ clock: () => 0 }),
    modules: [],
    seed: "fixed-test",
    timing: { mode: "fixed", stepMs: 10, maxStepsPerTick: 2 },
    ...options
  });
}

describe("fixed-step game runtime", () => {
  it("feeds each system the same logical steps regardless of host frame partition", () => {
    const run = (deltas: number[]) => {
      const runtime = createFixedRuntime({ timing: { mode: "fixed", stepMs: 10 } });
      const samples: Array<{ id: string; delta: number; elapsed: number; tick: number }> = [];
      for (const id of ["a", "b"]) {
        runtime.systems.register({
          id,
          update: ({ delta, elapsed, tick }) => {
            samples.push({ id, delta, elapsed, tick });
            expect(runtime.clock.snapshot()).toMatchObject({ delta, elapsed, ticks: tick });
          }
        });
      }
      runtime.start();
      for (const delta of deltas) runtime.tick(delta);
      return { clock: runtime.clock.snapshot(), samples };
    };
    expect(run([5, 7, 38])).toEqual(run([50]));
    expect(run([50]).samples.map(({ id, tick }) => `${id}:${tick}`)).toEqual([
      "a:1",
      "b:1",
      "a:2",
      "b:2",
      "a:3",
      "b:3",
      "a:4",
      "b:4",
      "a:5",
      "b:5"
    ]);
  });

  it("supports bounded catch-up, pause, speed and a precise editor step", () => {
    const runtime = createFixedRuntime();
    const samples: Array<Pick<WorldSystemContext, "delta" | "elapsed" | "tick">> = [];
    runtime.systems.register({
      id: "sample",
      update: ({ delta, elapsed, tick }) => samples.push({ delta, elapsed, tick })
    });
    runtime.start();
    runtime.tick(55);
    expect(samples).toHaveLength(2);
    expect(runtime.clock.snapshot().timing).toMatchObject({ accumulatorMs: 35 });
    runtime.stop();
    runtime.tick(1000);
    runtime.clock.setTimeScale(0);
    runtime.step();
    expect(samples.at(-1)).toEqual({ delta: 10, elapsed: 30, tick: 3 });
    expect(runtime.isRunning()).toBe(false);
    expect(runtime.clock.snapshot().timing).toMatchObject({ accumulatorMs: 35 });
    runtime.start();
    runtime.tick(1000);
    expect(samples).toHaveLength(3);
    runtime.clock.setTimeScale(2);
    runtime.tick(5);
    expect(samples.at(-1)).toEqual({ delta: 10, elapsed: 50, tick: 5 });
    expect(runtime.clock.snapshot().timing).toMatchObject({ accumulatorMs: 25 });
    expect(() => runtime.step()).toThrow(GameError);
    runtime.dispose();
    runtime.tick(10);
    runtime.step();
    expect(samples).toHaveLength(5);
  });

  it("stops on the original system error and never replays a partially executed step", () => {
    const runtime = createFixedRuntime();
    const error = new Error("partial mutation");
    const samples: string[] = [];
    runtime.systems.register({
      id: "a",
      update({ tick }) {
        samples.push(`a:${tick}`);
        if (tick === 2) throw error;
      }
    });
    runtime.systems.register({ id: "b", update: ({ tick }) => samples.push(`b:${tick}`) });
    runtime.start();
    expect(() => runtime.tick(35)).toThrow(error);
    expect(samples).toEqual(["a:1", "b:1", "a:2"]);
    expect(runtime.isRunning()).toBe(false);
    expect(runtime.clock.snapshot()).toMatchObject({
      elapsed: 20,
      ticks: 2,
      timing: { accumulatorMs: 15 }
    });
    runtime.tick(1000);
    expect(samples).toHaveLength(3);
    runtime.start();
    runtime.tick(0);
    expect(samples).toEqual(["a:1", "b:1", "a:2", "a:3", "b:3"]);
  });

  it("finishes the current system sequence before honoring a stop during catch-up", () => {
    const runtime = createFixedRuntime();
    const calls: string[] = [];
    runtime.systems.register({
      id: "a",
      update() {
        calls.push("a");
        runtime.stop();
      }
    });
    runtime.systems.register({
      id: "b",
      update() {
        calls.push("b");
      }
    });
    runtime.start();
    runtime.tick(50);
    expect(calls).toEqual(["a", "b"]);
    expect(runtime.clock.snapshot()).toMatchObject({
      ticks: 1,
      running: false,
      timing: { accumulatorMs: 40 }
    });
  });

  it("validates timing before installing modules", () => {
    const install = vi.fn();
    expect(() =>
      createFixedRuntime({
        timing: { mode: "fixed", stepMs: NaN },
        modules: [{ id: "module", install }]
      })
    ).toThrow(GameError);
    expect(install).not.toHaveBeenCalled();
  });
});

describe("runtime observation isolation", () => {
  it("does not read wall time when no profiler is installed", () => {
    const runtime = createFixedRuntime();
    const update = vi.fn();
    runtime.systems.register({ id: "update", update });
    const now = vi.spyOn(Date, "now");
    try {
      runtime.start();
      runtime.tick(20);
      runtime.stop();
      runtime.step();
      expect(update).toHaveBeenCalledTimes(3);
      expect(now).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it.each(["startFrame", "beginSystem", "endSystem", "endFrame"] as const)(
    "isolates a failing %s hook and its error reporter",
    (hook) => {
      const diagnostics: unknown[] = [];
      const profileError = new Error(`failed ${hook}`);
      const profiler: GameRuntimeProfiler = {
        startFrame: () => ({ id: "frame" }),
        beginSystem: () => ({ id: "span" }),
        endSystem: () => {},
        endFrame: () => {},
        [hook]: () => {
          throw profileError;
        }
      };
      const runtime = createFixedRuntime({
        profiler,
        onProfilerError(error) {
          diagnostics.push(error);
          throw new Error("diagnostic reporter failed too");
        }
      });
      const ticks: number[] = [];
      runtime.systems.register({ id: "update", update: ({ tick }) => ticks.push(tick) });
      runtime.start();
      runtime.tick(25);
      expect(ticks).toEqual([1, 2]);
      expect(runtime.isRunning()).toBe(true);
      expect(runtime.clock.snapshot()).toMatchObject({ ticks: 2, timing: { accumulatorMs: 5 } });
      expect(diagnostics).toEqual([profileError, profileError]);
    }
  );

  it("keeps the original system error when end hooks also fail", () => {
    const systemError = new Error("system failed");
    const profileError = new Error("profiler failed");
    const runtime = createFixedRuntime({
      profiler: {
        startFrame: () => ({ id: "frame" }),
        beginSystem: () => ({ id: "span" }),
        endSystem: () => {
          throw profileError;
        },
        endFrame: () => {
          throw profileError;
        }
      }
    });
    runtime.systems.register({
      id: "update",
      update() {
        throw systemError;
      }
    });
    runtime.start();
    expect(() => runtime.tick(25)).toThrow(systemError);
    expect(runtime.isRunning()).toBe(false);
    expect(runtime.clock.snapshot()).toMatchObject({ ticks: 1, timing: { accumulatorMs: 15 } });
  });

  it("profiles simulation steps including single-step and ignores paused host frames", () => {
    const frames: number[] = [];
    const closed: string[] = [];
    const runtime = createFixedRuntime({
      profiler: {
        startFrame: ({ tick }) => {
          frames.push(tick);
          return { id: String(tick) };
        },
        endFrame: ({ id }) => closed.push(id)
      }
    });
    runtime.tick(100);
    runtime.start();
    runtime.tick(5);
    runtime.tick(25);
    runtime.stop();
    runtime.tick(100);
    runtime.step();
    expect(frames).toEqual([1, 2, 3]);
    expect(closed).toEqual(["1", "2", "3"]);
    runtime.setProfiler(undefined);
    runtime.step();
    expect(frames).toEqual([1, 2, 3]);
  });
});
