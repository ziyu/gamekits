import { describe, expect, it, vi } from "vitest";
import {
  createJsonSaveCodec,
  createMemorySaveStore,
  createSaveManager,
  createSaveSectionMigrationRegistry,
  type SaveEnvelope,
  type SaveSectionMigration
} from "@gamekits/save";

function envelope(version = "1"): SaveEnvelope {
  return {
    format: "gamekits.save",
    formatVersion: "2",
    appId: "app",
    gameId: "game",
    gameVersion: "old",
    createdAt: 10,
    updatedAt: 20,
    slot: { id: "a" },
    compatibility: {},
    payload: {
      runtime: { seed: "s", clock: { ticks: 4, elapsed: 40 } },
      sections: {
        progress: { id: "progress", version, data: { coins: 7 } },
        world: { id: "world", version: "1", data: { unchanged: true } }
      }
    }
  };
}
function step(from: string, to: string): SaveSectionMigration {
  return {
    id: `${from}-to-${to}`,
    sectionId: "progress",
    from,
    to,
    migrate(section) {
      return { ...section, version: to, data: { ...(section.data as object), upgraded: to } };
    }
  };
}

describe("section migrations", () => {
  it("finds section-specific multi-step paths without changing envelope or unrelated schemas", async () => {
    const registry = createSaveSectionMigrationRegistry([
      step("1", "2"),
      step("2", "3"),
      { ...step("1", "3"), sectionId: "another" }
    ]);
    const old = envelope();
    const original = structuredClone(old);
    expect(registry.plan("progress", "1", "3").map(({ id }) => id)).toEqual(["1-to-2", "2-to-3"]);
    const next = await registry.migrate(old, [{ id: "progress", version: "3" }]);
    expect(old).toEqual(original);
    expect(next.formatVersion).toBe("2");
    expect(next.payload.sections.progress).toEqual({
      id: "progress",
      version: "3",
      data: { coins: 7, upgraded: "3" }
    });
    expect(next.payload.sections.world).toEqual(old.payload.sections.world);
    expect(next.createdAt).toBe(10);
    expect(next.updatedAt).toBe(20);
  });

  it("never guesses a downgrade or accepts a migration with the wrong output identity", async () => {
    const registry = createSaveSectionMigrationRegistry([step("1", "2")]);
    await expect(
      registry.migrate(envelope("99"), [{ id: "progress", version: "2" }])
    ).rejects.toMatchObject({ code: "save.section_migration_missing" });
    registry.register({
      ...step("2", "3"),
      migrate(section) {
        section.id = "foreign";
        return { ...section, version: "3" };
      }
    });
    const old = envelope("2");
    await expect(registry.migrate(old, [{ id: "progress", version: "3" }])).rejects.toMatchObject({
      code: "save.section_migration_failed"
    });
    expect(old.payload.sections.progress?.id).toBe("progress");
  });

  it("migrates before isolated restore and leaves the original persisted bytes intact", async () => {
    const store = createMemorySaveStore();
    const raw = await createJsonSaveCodec().encode(envelope());
    await store.write("a", raw, { id: "a" });
    const validate = vi.fn(() => ({ issues: [] }));
    const restore = vi.fn();
    const manager = createSaveManager({
      appId: "app",
      gameId: "game",
      gameVersion: "new",
      formatVersion: "2",
      store,
      sectionMigrations: createSaveSectionMigrationRegistry([step("1", "2")])
    });
    manager.registerContributor({
      id: "progress",
      version: "2",
      capture: () => undefined,
      validate,
      restore
    });
    const loaded = await manager.load("a", { restore: false });
    expect(loaded.migrated).toBe(true);
    expect(loaded.envelope.payload.sections.progress?.version).toBe("2");
    expect(restore).not.toHaveBeenCalled();
    await manager.restore(loaded.envelope);
    expect(validate).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledOnce();
    expect(await store.peek!("a")).toEqual(raw);
    await expect(manager.load("a", { migrate: false, restore: false })).rejects.toMatchObject({
      code: "save.section_migration_disabled"
    });
  });

  it("does not migrate excluded contributors or partially restore when migration fails", async () => {
    const store = createMemorySaveStore();
    await store.write("a", await createJsonSaveCodec().encode(envelope("99")), { id: "a" });
    const manager = createSaveManager({
      appId: "app",
      gameId: "game",
      gameVersion: "new",
      formatVersion: "2",
      store,
      sectionMigrations: createSaveSectionMigrationRegistry([step("1", "2")])
    });
    const restore = vi.fn();
    manager.registerContributor({
      id: "world",
      version: "1",
      order: 0,
      capture: () => undefined,
      restore
    });
    manager.registerContributor({
      id: "progress",
      version: "2",
      order: 1,
      capture: () => undefined,
      restore
    });
    await expect(manager.load("a")).rejects.toMatchObject({
      code: "save.section_migration_missing"
    });
    expect(restore).not.toHaveBeenCalled();
    expect((await manager.load("a", { contributors: { excludeIds: ["progress"] } })).migrated).toBe(
      false
    );
    expect(restore).toHaveBeenCalledOnce();
  });
});
