import { Clock, type ClockRestoreInput } from "@gamekits/core";
import { describe, expect, it } from "vitest";
import {
  createJsonSaveCodec,
  createMemorySaveStore,
  createSaveManager,
  type SaveEnvelope
} from "../src/index";

function envelope(clock: ClockRestoreInput): SaveEnvelope {
  return {
    format: "gamekits.save",
    formatVersion: "1",
    appId: "app",
    gameId: "game",
    gameVersion: "1",
    createdAt: 0,
    updatedAt: 0,
    slot: { id: "slot" },
    compatibility: {},
    payload: { runtime: { seed: "seed", clock }, sections: {} }
  };
}

describe("saved simulation timing", () => {
  it("round-trips the complete clock through a real save manager and continues identically", async () => {
    const original = new Clock({ mode: "fixed", stepMs: 10, maxStepsPerTick: 2, timeScale: 2 });
    original.start();
    original.tick(27);
    const manager = createSaveManager({
      appId: "app",
      gameId: "game",
      gameVersion: "1",
      formatVersion: "1",
      store: createMemorySaveStore()
    });
    await manager.save("slot", { runtime: { seed: "seed", clock: original.snapshot() } });
    const loaded = await manager.load("slot", { restore: false });
    const restored = new Clock({ mode: "fixed", stepMs: 10, maxStepsPerTick: 2 });
    restored.restore(loaded.envelope.payload.runtime.clock);
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.tick(3)).toEqual(original.tick(3));
    expect(restored.snapshot()).toMatchObject({
      ticks: 4,
      timing: { accumulatorMs: 20, timeScale: 2 }
    });
  });

  it("continues to accept legacy saves containing only elapsed and ticks", async () => {
    const codec = createJsonSaveCodec();
    const decoded = await codec.decode(await codec.encode(envelope({ elapsed: 30, ticks: 3 })));
    expect(decoded.payload.runtime.clock).toEqual({ elapsed: 30, ticks: 3 });
  });

  it.each([
    { mode: "unknown", timeScale: 1 },
    { mode: "fixed", stepMs: 0, accumulatorMs: 0, timeScale: 1 },
    { mode: "fixed", stepMs: 10, accumulatorMs: -1, timeScale: 1 },
    { mode: "fixed", stepMs: 10, accumulatorMs: null, timeScale: 1 },
    { mode: "fixed", stepMs: 10, accumulatorMs: 0 },
    { mode: "variable", timeScale: -1 }
  ])("rejects malformed timing on encode and decode: %j", (timing) => {
    const codec = createJsonSaveCodec({ checksum: false });
    const invalid = envelope({ elapsed: 10, ticks: 1, timing } as ClockRestoreInput);
    expect(() => codec.encode(invalid)).toThrow(
      expect.objectContaining({ code: "save.corrupted" })
    );
    expect(() => codec.decode(new TextEncoder().encode(JSON.stringify(invalid)))).toThrow(
      expect.objectContaining({ code: "save.corrupted" })
    );
  });

  it("does not overwrite an existing slot or restore contributors with malformed clock state", async () => {
    const store = createMemorySaveStore();
    const manager = createSaveManager({
      appId: "app",
      gameId: "game",
      gameVersion: "1",
      formatVersion: "1",
      store
    });
    let restores = 0;
    manager.registerContributor({
      id: "state",
      version: "1",
      capture: () => ({ id: "state", version: "1", data: {} }),
      restore: () => {
        restores += 1;
      }
    });
    const saved = await manager.save("slot", {
      runtime: { seed: "seed", clock: { elapsed: 10, ticks: 1 } }
    });
    const previousBytes = await store.read("slot");
    const invalidClock = {
      elapsed: 20,
      ticks: 2,
      timing: { mode: "fixed", stepMs: 10, timeScale: 1, accumulatorMs: -1 }
    } as ClockRestoreInput;
    await expect(
      manager.save("slot", { runtime: { seed: "seed", clock: invalidClock } })
    ).rejects.toMatchObject({ code: "save.corrupted" });
    expect(await store.read("slot")).toEqual(previousBytes);
    saved.envelope.payload.runtime.clock = invalidClock;
    await expect(manager.restore(saved.envelope)).rejects.toMatchObject({ code: "save.corrupted" });
    expect(restores).toBe(0);
  });
});
