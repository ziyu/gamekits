import { describe, expect, it } from "vitest";
import { createDataRegistry, type DataPack, type DataTypeDefinition } from "../src";

type CurrentDefinition = { stats: { power: number } };

function definition(): DataTypeDefinition<CurrentDefinition> {
  return {
    type: "definition",
    schemaVersion: 3,
    migrations: [
      {
        from: 1,
        to: 2,
        migrate: (value) => ({ power: (value as { legacyPower: number }).legacyPower })
      },
      {
        from: 2,
        to: 3,
        migrate: (value) => ({ stats: { power: (value as { power: number }).power } })
      }
    ],
    normalize: (value) => ({ stats: { power: value.stats.power + 1 } }),
    validate: ({ data }) =>
      typeof data.stats.power === "number"
        ? []
        : [{ code: "invalid_power", message: "Expected power", severity: "error" }],
    indexes: [{ id: "power", values: ({ data }) => [String(data.stats.power)] }]
  };
}

function legacyPack(): DataPack {
  return {
    id: "pack",
    version: "release-2026",
    entries: [{ type: "definition", id: "first", data: { legacyPower: 4 } }]
  };
}

describe("explicit data schema migration", () => {
  it("requires opt-in and upgrades consecutive versions before normalization and validation", () => {
    const registry = createDataRegistry();
    registry.registerType(definition());
    const pack = legacyPack();
    expect(registry.validatePack(pack).diagnostics).toMatchObject([
      { code: "data.migration_required", path: "entries[0]", sourcePackId: "pack" }
    ]);
    expect(() => registry.registerPack(pack)).toThrow(/data.migration_required/);
    const preview = registry.validatePack(pack, { migrate: true });
    expect(preview.diagnostics).toEqual([]);
    expect(preview.documents[0]).toMatchObject({ schemaVersion: 3, data: { stats: { power: 5 } } });
    expect(registry.revision()).toBe(0);
    registry.registerPack(pack, { migrate: true });
    expect(registry.query({ index: { id: "power", value: "5" } })).toHaveLength(1);
    expect(registry.exportPack("pack")).toMatchObject({
      version: "release-2026",
      entries: [{ schemaVersion: 3, data: { stats: { power: 5 } } }]
    });
    expect(pack).toEqual(legacyPack());
  });

  it("defaults legacy types and entries to version one without changing their shape", () => {
    const registry = createDataRegistry();
    registry.registerType({ type: "definition" });
    registry.registerPack(legacyPack());
    expect(registry.get("definition", "first")).not.toHaveProperty("schemaVersion");
    expect(registry.exportPack("pack").entries[0]).not.toHaveProperty("schemaVersion");
  });

  it("rejects future versions, invalid versions, and missing upgrade steps without committing", () => {
    const registry = createDataRegistry();
    registry.registerType({ ...definition(), migrations: [definition().migrations![0]!] });
    expect(registry.validatePack(legacyPack(), { migrate: true }).diagnostics).toMatchObject([
      { code: "data.missing_migration" }
    ]);
    for (const schemaVersion of [0, 1.5, 4]) {
      const pack = legacyPack();
      pack.entries[0]!.schemaVersion = schemaVersion;
      expect(() => registry.registerPack(pack, { migrate: true })).toThrow(
        schemaVersion === 4 ? /data.future_schema_version/ : /data.invalid_schema_version/
      );
    }
    expect(registry.snapshot().documents).toEqual([]);
    expect(registry.revision()).toBe(0);
  });

  it("validates migration declarations when the type is registered", () => {
    const registry = createDataRegistry();
    for (const migrations of [
      [{ from: 1, to: 3, migrate: (value: unknown) => value }],
      [{ from: 3, to: 4, migrate: (value: unknown) => value }],
      [definition().migrations![0]!, definition().migrations![0]!]
    ]) {
      expect(() => registry.registerType({ ...definition(), migrations })).toThrow(
        /data.invalid_migration/
      );
    }
    expect(() => registry.registerType({ type: "invalid", schemaVersion: -1 })).toThrow(
      /data.invalid_schema_version/
    );
    expect(registry.types()).toEqual([]);
  });

  it("isolates migration inputs and outputs and rolls back a failing migration batch", () => {
    const registry = createDataRegistry();
    let returned: { power: number } | undefined;
    registry.registerType({
      type: "definition",
      schemaVersion: 2,
      migrations: [
        {
          from: 1,
          to: 2,
          migrate: (value) => {
            const input = value as { legacyPower: number };
            input.legacyPower += 1;
            if (input.legacyPower === 0) throw new Error("cannot migrate");
            returned = { power: input.legacyPower };
            return returned;
          }
        }
      ]
    });
    const pack = legacyPack();
    registry.registerPack(pack, { migrate: true });
    returned!.power = 99;
    expect(registry.getValue("definition", "first")).toEqual({ power: 5 });
    expect(pack).toEqual(legacyPack());
    const before = registry.snapshot();
    expect(() =>
      registry.applyChanges(
        {
          replace: [
            { ...pack, entries: [{ type: "definition", id: "first", data: { legacyPower: 7 } }] }
          ],
          register: [
            {
              id: "broken",
              version: "1",
              entries: [{ type: "definition", id: "broken", data: { legacyPower: -1 } }]
            }
          ]
        },
        { migrate: true }
      )
    ).toThrow(/cannot migrate/);
    expect(registry.snapshot()).toEqual(before);
  });
});
