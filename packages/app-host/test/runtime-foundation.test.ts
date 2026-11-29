import { createCameraController3D } from "@gamekits/camera-core";
import { defineGameModule } from "@gamekits/core";
import { createDataRegistry, type DataRegistry } from "@gamekits/data";
import { createEventBus } from "@gamekits/event-bus";
import { createGame } from "@gamekits/game-runtime";
import {
  createGasDataTypes,
  createGasHandle,
  createGasModule,
  createGasSaveContributor
} from "@gamekits/gas";
import { createMemorySaveStore, createSaveManager } from "@gamekits/save";
import { createKootaWorld } from "@gamekits/world-koota";
import { describe, expect, it, vi } from "vitest";
import {
  createConfiguredAppHost,
  createStandardAppProfile,
  createStandardCamera3DModule,
  defineGameApp
} from "../src";

function content() {
  const registry = createDataRegistry();
  for (const type of createGasDataTypes()) registry.registerType(type);
  // Input ordering is deliberately opposite to the dependency ordering.
  registry.registerPacks([
    {
      id: "rules",
      version: "1",
      dependencies: [{ id: "attributes", version: "1" }],
      entries: [
        {
          type: "gas.effect",
          id: "poison",
          data: {
            id: "poison",
            periodMs: 50,
            durationMs: 300,
            periodicModifiers: [{ attribute: "health", operation: "add", value: -1 }]
          }
        },
        {
          type: "gas.ability",
          id: "cast",
          data: {
            id: "cast",
            cooldownMs: 400,
            execution: { preparingMs: 100 },
            effects: [{ effectId: "poison", target: "self" }]
          }
        },
        {
          type: "gas.actor",
          id: "hero",
          data: { id: "hero", attributes: { health: 100 }, abilities: ["cast"] }
        }
      ]
    },
    {
      id: "attributes",
      version: "1",
      entries: [
        {
          type: "gas.attribute",
          id: "health",
          data: { id: "health", min: 0, max: 100, defaultValue: 100 }
        }
      ]
    }
  ]);
  return registry;
}

function session(registry: DataRegistry, maxStepsPerTick = 2) {
  const gas = createGasHandle();
  const world = createKootaWorld();
  const game = createGame({
    world,
    eventBus: createEventBus(),
    seed: "foundation-contract",
    timing: { mode: "fixed", stepMs: 50, maxStepsPerTick },
    modules: [createGasModule({ dataRegistry: registry, handle: gas })]
  });
  gas.createActor({ actorId: "hero", definitionId: "hero" });
  return { game, gas };
}

describe("runtime foundation composition", () => {
  it("boots standard data services with mutually referencing packs in one commit", async () => {
    const registry = createDataRegistry();
    registry.registerType<{ target: string }>({
      type: "node",
      references: (document) => [{ type: "node", id: document.data.target, path: "target" }]
    });
    const app = defineGameApp({ id: "atomic-data", services: [{ id: "data" }] });
    const profile = createStandardAppProfile({
      id: "atomic-data",
      services: {
        data: {
          registry,
          dataPacks: () => [
            { id: "a", version: "1", entries: [{ type: "node", id: "a", data: { target: "b" } }] },
            { id: "b", version: "1", entries: [{ type: "node", id: "b", data: { target: "a" } }] }
          ]
        }
      }
    });
    const { host } = createConfiguredAppHost({ app, profile, context: {} });
    await host.boot();
    expect(registry.snapshot().packs).toEqual(["a", "b"]);
    expect(registry.revision()).toBe(1);
    await host.dispose();
  });

  it("keeps the pre-boot registry unchanged if any standard data pack is invalid", async () => {
    const registry = content();
    const before = registry.snapshot();
    const app = defineGameApp({ id: "invalid-data", services: [{ id: "data" }] });
    const profile = createStandardAppProfile({
      id: "invalid-data",
      services: {
        data: {
          registry,
          dataPacks: () => [
            {
              id: "tag",
              version: "1",
              entries: [{ type: "gas.tag", id: "new-tag", data: { id: "new-tag" } }]
            },
            {
              id: "broken",
              version: "1",
              entries: [
                {
                  type: "gas.ability",
                  id: "broken",
                  data: { id: "broken", effects: [{ effectId: "missing" }] }
                }
              ]
            }
          ]
        }
      }
    });
    const { host } = createConfiguredAppHost({ app, profile, context: {} });
    await expect(host.boot()).rejects.toMatchObject({ code: "app_host.service_lifecycle_failed" });
    expect(registry.snapshot()).toEqual(before);
    await host.dispose();
  });

  it("executes the same GAS phases and periodic effects for different host frame partitions", () => {
    const registry = content();
    const coarse = session(registry);
    const fine = session(registry);
    for (const current of [coarse, fine]) {
      current.gas.requestAbilityExecution({ actorId: "hero", abilityId: "cast" });
      current.game.start();
    }
    coarse.game.tick(500);
    for (let i = 0; i < 4; i++) coarse.game.tick(0);
    for (let i = 0; i < 20; i++) fine.game.tick(25);
    expect(coarse.gas.captureCheckpoint()).toEqual(fine.gas.captureCheckpoint());
    expect(coarse.gas.getActor("hero").attributes.current.health).toBe(95);
    expect(coarse.game.clock.snapshot()).toEqual(fine.game.clock.snapshot());
    coarse.game.dispose();
    fine.game.dispose();
  });

  it("restores an in-flight ability and clock backlog through SaveManager into an independent session", async () => {
    const registry = content();
    const original = session(registry, 1);
    original.gas.requestAbilityExecution({ actorId: "hero", abilityId: "cast" });
    original.game.start();
    original.game.tick(175); // 50 ms committed; 125 ms remains, including a pending ability commit.
    original.game.stop();
    const store = createMemorySaveStore();
    const manager = (gas: ReturnType<typeof createGasHandle>) => {
      const save = createSaveManager({
        appId: "foundation",
        gameId: "foundation",
        gameVersion: "1",
        formatVersion: "1",
        store,
        clock: () => 1
      });
      save.registerContributor(createGasSaveContributor({ handle: gas }));
      return save;
    };
    await manager(original.gas).save("checkpoint", {
      runtime: { seed: "foundation-contract", clock: original.game.clock.snapshot() }
    });
    const resumed = session(registry, 3); // The work budget can differ without changing simulation state.
    const loaded = await manager(resumed.gas).load("checkpoint");
    resumed.game.clock.restore({ ...loaded.envelope.payload.runtime.clock, running: false });
    expect(resumed.game.clock.snapshot()).toEqual(original.game.clock.snapshot());
    for (const current of [original, resumed]) {
      current.game.start();
      current.game.tick(325);
      for (let i = 0; i < 9; i++) current.game.tick(0);
    }
    expect(resumed.gas.captureCheckpoint()).toEqual(original.gas.captureCheckpoint());
    expect(resumed.game.clock.snapshot()).toEqual(original.game.clock.snapshot());
    expect(resumed.gas.getActor("hero").attributes.current.health).toBe(95);
    original.game.dispose();
    resumed.game.dispose();
  });

  it("publishes an edited content revision only after all references and pack dependencies remain valid", () => {
    const registry = content();
    const draft = registry.exportPack("rules");
    draft.version = "2";
    const effect = draft.entries.find((entry) => entry.id === "poison")!.data as {
      periodicModifiers: Array<{ value: number }>;
    };
    effect.periodicModifiers[0]!.value = -3;
    registry.replacePack(draft);
    const revision = registry.revision();
    const published = registry.snapshot();
    expect(() => registry.unregisterPack("attributes")).toThrow();
    expect(registry.revision()).toBe(revision);
    expect(registry.snapshot()).toEqual(published);
    const current = session(registry, 10);
    current.gas.requestAbilityExecution({ actorId: "hero", abilityId: "cast" });
    current.game.start();
    current.game.tick(500);
    expect(current.gas.getActor("hero").attributes.current.health).toBe(85);
    current.game.dispose();
  });

  it("defers spatial camera sync until ticking and removes input subscriptions on disposal", () => {
    const eventBus = createEventBus();
    const controller = createCameraController3D({ viewport: { width: 800, height: 600 } });
    const sync = vi.fn();
    const game = createGame({
      world: createKootaWorld(),
      eventBus,
      seed: "camera",
      modules: [
        createStandardCamera3DModule({
          controller,
          sync,
          resolveFollowTarget: (entity) => (entity === "hero" ? { x: 10, y: 2, z: 5 } : undefined),
          actions: [
            {
              actionId: "follow",
              phases: ["started"],
              command: { type: "follow", entity: "hero" }
            },
            {
              actionId: "pan",
              command: (payload) => ({
                type: "pan",
                offset: { x: Number(payload.amount), y: 0, z: 0 }
              })
            }
          ]
        })
      ]
    });
    expect(sync).not.toHaveBeenCalled();
    eventBus.emit("input.action", { actionId: "follow", phase: "ended" });
    expect(controller.getState().mode).toBe("free");
    eventBus.emit("input.action", { actionId: "follow", phase: "started" });
    expect(sync).not.toHaveBeenCalled();
    game.start();
    game.tick(16);
    expect(controller.getState().target).toEqual({ x: 10, y: 2, z: 5 });
    expect(sync).toHaveBeenCalledTimes(1);
    eventBus.emit("input.action", { actionId: "pan", amount: 3 });
    expect(controller.getState().target.x).toBe(13);
    expect(controller.getState().mode).toBe("free");
    game.dispose();
    const disposedState = controller.getState();
    eventBus.emit("input.action", { actionId: "pan", amount: 100 });
    game.tick(16);
    expect(controller.getState()).toEqual(disposedState);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("does not retain camera input listeners when module installation fails", () => {
    const eventBus = createEventBus();
    const controller = createCameraController3D({ viewport: { width: 800, height: 600 } });
    const before = controller.getState();
    expect(() =>
      createGame({
        world: createKootaWorld(),
        eventBus,
        seed: "collision",
        modules: [
          defineGameModule({
            id: "collision",
            install(ctx) {
              ctx.systems.register({ id: "gamekits.camera3d.sync", update() {} });
            }
          }),
          createStandardCamera3DModule({
            controller,
            actions: [{ actionId: "pan", command: { type: "pan", offset: { x: 1, y: 0, z: 0 } } }]
          })
        ]
      })
    ).toThrow();
    eventBus.emit("input.action", { actionId: "pan" });
    expect(controller.getState()).toEqual(before);
  });
});
