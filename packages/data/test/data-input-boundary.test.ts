import { describe, expect, it } from "vitest";
import {
  createDataRegistry,
  DataRegistryError,
  type DataMutationOptions,
  type DataPack,
  type DataRegistryChanges,
  type DataTypeDefinition
} from "../src";

function pack(id: string, value = 1): DataPack {
  return { id, version: "1", entries: [{ type: "definition", id, data: { value } }] };
}

describe("data transaction input capture", () => {
  it("cannot overwrite an existing pack when a hook changes the caller's pack id", () => {
    const registry = createDataRegistry();
    let candidate: DataPack | undefined;
    registry.registerType({
      type: "definition",
      normalize(value) {
        if (candidate) candidate.id = "base";
        return value;
      }
    });
    registry.registerPack(pack("base"));
    const base = registry.get("definition", "base");
    candidate = pack("new", 2);
    const result = registry.registerPacks([candidate]);
    expect(result.registered).toEqual(["new"]);
    expect(registry.snapshot().packs).toEqual(["base", "new"]);
    expect(registry.get("definition", "base")).toBe(base);
    expect(registry.get("definition", "new")).toMatchObject({
      sourcePackId: "new",
      data: { value: 2 }
    });
    expect(registry.exportPack("base").id).toBe("base");
    expect(registry.exportPack("new").id).toBe("new");
  });

  it("captures later packs, all operation arrays, and result identities before any hook", () => {
    const registry = createDataRegistry();
    let changes: DataRegistryChanges | undefined;
    const first = pack("first", 2);
    const later = pack("later", 3);
    const replacement = pack("replacement", 4);
    registry.registerType({
      type: "definition",
      normalize(value, context) {
        if (changes && context.pack.id === "first") {
          first.id = "keep";
          later.id = "keep";
          later.entries[0]!.id = "keep";
          later.entries[0]!.data = { value: 99 };
          replacement.id = "keep";
          replacement.entries.length = 0;
          changes.register!.length = 0;
          changes.register!.push(pack("unexpected"));
          changes.replace = [];
          changes.remove![0] = "keep";
        }
        return value;
      }
    });
    registry.registerPacks([pack("keep"), pack("replacement"), pack("removed")]);
    const keep = registry.get("definition", "keep");
    changes = { register: [first, later], replace: [replacement], remove: ["removed"] };
    const result = registry.applyChanges(changes);
    expect(result).toMatchObject({
      registered: ["first", "later"],
      replaced: ["replacement"],
      removed: ["removed"],
      revision: 2
    });
    expect(registry.snapshot().packs).toEqual(["keep", "replacement", "first", "later"]);
    expect(registry.get("definition", "keep")).toBe(keep);
    expect(registry.getValue("definition", "later")).toEqual({ value: 3 });
    expect(registry.getValue("definition", "replacement")).toEqual({ value: 4 });
    expect(registry.has("definition", "unexpected")).toBe(false);
  });

  it.each([false, true])(
    "captures the migrate option before earlier hooks can change it: %s",
    (migrate) => {
      const registry = createDataRegistry();
      const options = { migrate };
      registry.registerType({
        type: "definition",
        normalize(value) {
          options.migrate = !migrate;
          return value;
        }
      });
      registry.registerType({
        type: "versioned",
        schemaVersion: 2,
        migrations: [{ from: 1, to: 2, migrate: (value) => ({ upgraded: value }) }]
      });
      const changes = {
        register: [
          pack("first"),
          { id: "later", version: "1", entries: [{ type: "versioned", id: "later", data: 5 }] }
        ]
      };
      if (migrate) {
        registry.applyChanges(changes, options);
        expect(registry.getValue("versioned", "later")).toEqual({ upgraded: 5 });
      } else {
        expect(() => registry.applyChanges(changes, options)).toThrow(/data.migration_required/);
        expect(registry.snapshot().packs).toEqual([]);
      }
    }
  );
});

describe("data transaction input diagnostics", () => {
  it.each([
    null,
    7,
    "changes",
    [],
    { register: 3 },
    { register: null },
    { replace: {} },
    { remove: false },
    { register: [null] },
    { replace: [3] },
    { remove: [null] },
    { register: [{ id: "invalid", version: "1", entries: null }] },
    { regitser: [] }
  ])(
    "rejects malformed changes without hooks, a partial commit, or a raw TypeError: %j",
    (input) => {
      const registry = createDataRegistry();
      let calls = 0;
      registry.registerType({
        type: "definition",
        normalize: (value) => {
          calls += 1;
          return value;
        }
      });
      registry.registerPack(pack("base"));
      calls = 0;
      const before = registry.snapshot();
      const validation = registry.validateChanges(input as DataRegistryChanges);
      expect(validation.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: expect.stringMatching(/^data\./), severity: "error" })
        ])
      );
      expect(() => registry.applyChanges(input as DataRegistryChanges)).toThrow(DataRegistryError);
      expect(registry.snapshot()).toEqual(before);
      expect(calls).toBe(0);
    }
  );

  it.each([null, 7, { migrate: null }, { migrate: "false" }, { migrate: 1 }, { migrate: [] }])(
    "requires explicit boolean migration options: %j",
    (options) => {
      const registry = createDataRegistry();
      registry.registerType({
        type: "definition",
        schemaVersion: 2,
        migrations: [{ from: 1, to: 2, migrate: (value) => value }]
      });
      const result = registry.validatePack(pack("candidate"), options as DataMutationOptions);
      expect(result.diagnostics).toMatchObject([{ code: "data.invalid_options" }]);
      expect(() =>
        registry.registerPack(pack("candidate"), options as DataMutationOptions)
      ).toThrow(/data.invalid_options/);
      expect(registry.revision()).toBe(0);
    }
  );

  it("does not interpret a null schema version as an omitted version", () => {
    const registry = createDataRegistry();
    expect(() =>
      registry.registerType({
        type: "definition",
        schemaVersion: null
      } as unknown as DataTypeDefinition)
    ).toThrow(/data.invalid_schema_version/);
    registry.registerType({ type: "definition" });
    const candidate = pack("candidate");
    (candidate.entries[0] as { schemaVersion: unknown }).schemaVersion = null;
    expect(registry.validatePack(candidate).diagnostics).toMatchObject([
      { code: "data.invalid_schema_version" }
    ]);
    expect(() => registry.registerPack(candidate)).toThrow(/data.invalid_schema_version/);
    expect(registry.snapshot().packs).toEqual([]);
  });

  it.each([null, { op: "replace" }, true])(
    "does not silently ignore malformed patch containers: %j",
    (patches) => {
      const registry = createDataRegistry();
      registry.registerType({ type: "definition" });
      const candidate = { ...pack("candidate"), patches } as unknown as DataPack;
      expect(registry.validatePack(candidate).diagnostics).toMatchObject([
        { code: "data.invalid_patches" }
      ]);
      expect(() => registry.registerPack(candidate)).toThrow(/data.invalid_patches/);
      expect(registry.snapshot().packs).toEqual([]);
    }
  );
});
