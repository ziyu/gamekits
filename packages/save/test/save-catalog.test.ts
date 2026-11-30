import { describe, expect, it, vi } from "vitest";
import {
  createJsonSaveCodec,
  createMemorySaveStore,
  createSaveManager,
  type SaveMetadataPatch,
  type SaveStore
} from "@gamekits/save";

function fixture(store: SaveStore = createMemorySaveStore()) {
  let now = 100;
  const capture = vi.fn(() => ({ id: "progress", version: "1", data: { coins: 7 } }));
  const restore = vi.fn();
  const manager = createSaveManager({
    appId: "app",
    gameId: "game",
    gameVersion: "1.0",
    formatVersion: "2",
    store,
    clock: () => now
  });
  manager.registerContributor({ id: "progress", version: "1", capture, restore });
  const save = (label?: string) =>
    manager.save("a", {
      runtime: { seed: "seed", clock: { ticks: 7, elapsed: 70 } },
      ...(label === undefined ? {} : { metadata: { label } })
    });
  return {
    store,
    manager,
    save,
    capture,
    restore,
    time(value: number) {
      now = value;
    }
  };
}

describe("save catalog operations", () => {
  it("renames persisted metadata without capturing progress or changing gameplay timestamps", async () => {
    const f = fixture();
    const before = await f.save("First sect");
    f.time(900);
    const renamed = await f.manager.rename("a", "  山海宗  ");
    expect(renamed.envelope.slot.label).toBe("山海宗");
    expect(renamed.envelope.payload).toEqual(before.envelope.payload);
    expect(renamed.envelope.createdAt).toBe(100);
    expect(renamed.envelope.updatedAt).toBe(100);
    expect(f.capture).toHaveBeenCalledTimes(1);
    expect(f.restore).not.toHaveBeenCalled();
    const raw = await f.manager.export("a");
    expect(await createJsonSaveCodec().decode(raw)).toEqual(renamed.envelope);
    expect(await f.manager.list()).toEqual([
      expect.objectContaining({
        id: "a",
        label: "山海宗",
        createdAt: 100,
        updatedAt: 100,
        bytes: raw.byteLength
      })
    ]);
    const continued = await f.save();
    expect(continued.envelope.slot.label).toBe("山海宗");
    expect(continued.envelope.createdAt).toBe(100);
    expect(continued.envelope.updatedAt).toBe(900);
  });

  it("keeps names when another manager saves through the same store", async () => {
    const first = fixture();
    await first.save("Old");
    const second = fixture(first.store);
    await second.manager.rename("a", "New");
    expect((await first.save()).envelope.slot.label).toBe("New");
  });

  it("preserves the creation time of legacy summaries restored into a candidate manager", async () => {
    const store = createMemorySaveStore();
    const source = fixture(store);
    const saved = await source.save("Legacy");
    await store.write("a", await source.manager.export("a"), { id: "a", label: "Legacy" });
    const candidate = fixture(store);
    candidate.time(900);
    await candidate.manager.restore(saved.envelope);
    expect((await candidate.save()).envelope.createdAt).toBe(100);
  });

  it("supports explicit metadata clearing and rejects identity or invalid field changes", async () => {
    const f = fixture();
    await f.save("Name");
    await f.manager.updateMetadata("a", { tags: ["one", "one"], playtimeMs: 800 });
    expect((await f.manager.list())[0]?.tags).toEqual(["one"]);
    await f.manager.updateMetadata("a", { label: null, tags: null });
    expect((await f.manager.inspect("a")).envelope.slot).toEqual({ id: "a", playtimeMs: 800 });
    const expected = await f.manager.export("a");
    for (const patch of [
      { id: "other" },
      { label: "  " },
      { label: "x".repeat(121) },
      { label: "bad\nname" },
      { playtimeMs: -1 },
      { playtimeMs: Number.NaN },
      { tags: [7] },
      { unknown: true }
    ]) {
      await expect(f.manager.updateMetadata("a", patch as SaveMetadataPatch)).rejects.toMatchObject(
        { code: "save.invalid_metadata" }
      );
      expect(await f.manager.export("a")).toEqual(expected);
    }
  });

  it("exports opaque damaged or future data without attempting decode or restore", async () => {
    const f = fixture();
    const raw = new TextEncoder().encode('{"future":999, broken data');
    await f.store.write("a", raw, { id: "a" });
    expect(await f.manager.export("a")).toEqual(raw);
    await expect(f.manager.rename("a", "new")).rejects.toBeDefined();
    expect(await f.manager.export("a")).toEqual(raw);
    expect(f.capture).not.toHaveBeenCalled();
    expect(f.restore).not.toHaveBeenCalled();
  });

  it("refuses unsafe metadata or export fallbacks on stores without the capabilities", async () => {
    const backing = createMemorySaveStore();
    const { peek: _peek, replace: _replace, ...legacy } = backing;
    const f = fixture(legacy);
    await f.save("Original");
    await expect(f.manager.rename("a", "New")).rejects.toMatchObject({
      code: "save.metadata_unsupported"
    });
    await expect(f.manager.export("a")).rejects.toMatchObject({
      code: "save.readonly_unsupported"
    });
    expect((await backing.list())[0]?.label).toBe("Original");
  });

  it("fails compare-and-swap when another writer advances the checkpoint during rename", async () => {
    const store = createMemorySaveStore();
    const f = fixture(store);
    await f.save("First");
    const original = store.replace!;
    store.replace = async (id, expected, data, metadata) => {
      const newer = new TextEncoder().encode("newer checkpoint");
      await store.write(id, newer, { id, label: "Concurrent" });
      return original(id, expected, data, metadata);
    };
    await expect(f.manager.rename("a", "Must not win")).rejects.toMatchObject({
      code: "save.write_conflict"
    });
    expect(new TextDecoder().decode(await f.manager.export("a"))).toBe("newer checkpoint");
    expect((await store.list())[0]?.label).toBe("Concurrent");
  });
});
