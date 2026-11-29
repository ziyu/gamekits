import {
  defineWorldCheckpointConformanceTests,
  defineWorldConformanceTests
} from "@gamekits/test-utils";
import { defineComponent } from "@gamekits/world";
import { afterEach, describe, expect, it } from "vitest";
import { createKootaWorld, type KootaGameWorld } from "../src/index";

const worlds = new Set<KootaGameWorld>();
function createWorld() {
  const world = createKootaWorld();
  worlds.add(world);
  return world;
}
afterEach(() => {
  for (const world of worlds) world.dispose();
  worlds.clear();
});

defineWorldConformanceTests("Koota", createWorld);
defineWorldCheckpointConformanceTests("Koota", createWorld);

const Position = defineComponent({
  id: "lifecycle.position",
  create: (data?: Partial<{ x: number }>) => ({ x: data?.x ?? 0 })
});

describe("Koota world ownership", () => {
  it("releases native world capacity across repeated session replacement", () => {
    const retained = createWorld();
    const retainedEntity = retained.spawn();
    retained.add(retainedEntity, Position, { x: 7 });
    // Native Koota only permits sixteen simultaneous worlds. Despawning entities
    // is insufficient: each disposed candidate must release its native world ID.
    for (let index = 0; index < 40; index++) {
      const candidate = createWorld();
      const entity = candidate.spawnWithId("candidate");
      candidate.add(entity, Position, { x: index });
      expect(candidate.query([Position])).toEqual([entity]);
      candidate.dispose();
      candidate.dispose();
      expect(candidate.isDisposed()).toBe(true);
      expect(retained.get(retainedEntity, Position)).toEqual({ x: 7 });
    }
    expect(retained.isDisposed()).toBe(false);
  });

  it("rejects stale world access after its native capacity has been reused", () => {
    const previous = createWorld();
    const entity = previous.spawn();
    previous.add(entity, Position);
    previous.dispose();
    const replacement = createWorld();
    const replacementEntity = replacement.spawn();
    replacement.add(replacementEntity, Position, { x: 99 });
    for (const operation of [
      () => previous.spawn(),
      () => previous.spawnWithId("stale"),
      () => previous.despawn(entity),
      () => previous.has(entity),
      () => previous.add(entity, Position),
      () => previous.get(entity, Position),
      () => previous.set(entity, Position, { x: 0 }),
      () => previous.remove(entity, Position),
      () => previous.query(),
      () => previous.count()
    ]) {
      expect(operation).toThrowError(expect.objectContaining({ code: "world.disposed" }));
    }
    expect(replacement.query()).toEqual([replacementEntity]);
    expect(replacement.get(replacementEntity, Position)).toEqual({ x: 99 });
  });
});
