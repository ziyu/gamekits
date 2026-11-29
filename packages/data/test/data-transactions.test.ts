import { describe, expect, it } from "vitest";
import {
  createDataRegistry,
  DataRegistryError,
  type DataPack,
  type DataPackEntry,
  type DataTypeDefinition
} from "../src";

type Definition = { value: number; target?: string; optional?: boolean; group?: string };

function entry(id: string, data: Definition = { value: 1 }): DataPackEntry<Definition> {
  return { type: "test.definition", id, data };
}

function pack(id: string, ...entries: DataPackEntry[]): DataPack {
  return { id, version: "1.0.0", entries };
}

function registryWithDefinitions(patch: Partial<DataTypeDefinition<Definition>> = {}) {
  const registry = createDataRegistry();
  registry.registerType<Definition>({
    type: "test.definition",
    references: ({ data }) =>
      data.target
        ? [
            {
              type: "test.definition",
              id: data.target,
              path: "target",
              optional: data.optional === true
            }
          ]
        : [],
    indexes: [{ id: "group", values: ({ data }) => [data.group ?? "default"] }],
    ...patch
  });
  return registry;
}

describe("atomic data pack changes", () => {
  it("resolves cross-pack references against the complete batch independent of input order", () => {
    for (const reverse of [false, true]) {
      const registry = registryWithDefinitions();
      const packs = [
        pack("actors", entry("actor", { value: 1, target: "visual" })),
        pack("visuals", entry("visual"))
      ];
      const preview = registry.validateChanges({ register: reverse ? packs.reverse() : packs });
      expect(preview.diagnostics).toEqual([]);
      expect(preview.revision).toBe(0);
      expect(registry.snapshot().packs).toEqual([]);
      const result = registry.registerPacks(packs);
      expect(result.revision).toBe(1);
      expect(result.documents).toHaveLength(2);
      expect(registry.referencesTo({ type: "test.definition", id: "visual" })).toHaveLength(1);
    }
  });

  it("rejects the entire batch without changing documents, references, indexes, or revision", () => {
    const registry = registryWithDefinitions();
    registry.registerPack(pack("base", entry("existing", { value: 7, group: "old" })));
    const original = registry.get("test.definition", "existing");
    const before = registry.snapshot();
    expect(() =>
      registry.registerPacks([
        pack("good", entry("candidate", { value: 8, group: "new" })),
        pack("broken", entry("broken", { value: 0, target: "absent" }))
      ])
    ).toThrow(DataRegistryError);
    expect(registry.snapshot()).toEqual(before);
    expect(registry.get("test.definition", "existing")).toBe(original);
    expect(registry.query({ index: { id: "group", value: "new" } })).toEqual([]);
  });

  it("replaces and removes packs using all retained references and no stale indexes", () => {
    const registry = registryWithDefinitions();
    registry.registerPacks([
      pack("actors", entry("actor", { value: 1, target: "visual", group: "old" })),
      pack("visuals", entry("visual"))
    ]);
    const original = registry.get<Definition>("test.definition", "actor");
    const before = registry.snapshot();
    expect(() => registry.unregisterPack("visuals")).toThrow(/data.missing_reference/);
    expect(() => registry.replacePack(pack("visuals", entry("other")))).toThrow(
      /data.missing_reference/
    );
    expect(registry.snapshot()).toEqual(before);

    const result = registry.applyChanges({
      remove: ["visuals"],
      replace: [pack("actors", entry("actor", { value: 2, group: "new" }))]
    });
    expect(result).toMatchObject({ revision: 2, removed: ["visuals"], replaced: ["actors"] });
    expect(registry.references()).toEqual([]);
    expect(registry.query({ index: { id: "group", value: "old" } })).toEqual([]);
    expect(registry.query({ index: { id: "group", value: "new" } })).toHaveLength(1);
    expect(original.data.value).toBe(1);
    expect(registry.getValue<Definition>("test.definition", "actor").value).toBe(2);
    registry.unregisterPack("actors");
    expect(registry.snapshot()).toMatchObject({
      revision: 3,
      packs: [],
      documents: [],
      references: []
    });
  });

  it("permits optional missing references while keeping their source facts", () => {
    const registry = registryWithDefinitions();
    registry.registerPacks([
      pack("actors", entry("actor", { value: 1, target: "visual", optional: true })),
      pack("visuals", entry("visual"))
    ]);
    registry.unregisterPack("visuals");
    expect(registry.references()).toMatchObject([{ optional: true, to: { id: "visual" } }]);
  });

  it("validates dependencies and exact versions against the final candidate registry", () => {
    const registry = registryWithDefinitions();
    const dependent = {
      ...pack("dependent", entry("dependent")),
      dependencies: [{ id: "base", version: "1.0.0" }]
    };
    expect(registry.validateChanges({ register: [dependent] }).diagnostics).toMatchObject([
      { code: "data.missing_dependency", sourcePackId: "dependent", path: "dependencies[0]" }
    ]);
    registry.registerPacks([dependent, pack("base", entry("base"))]);
    const upgraded = { ...pack("base", entry("base")), version: "2.0.0" };
    expect(() => registry.replacePack(upgraded)).toThrow(/data.dependency_version_mismatch/);
    expect(() => registry.unregisterPack("base")).toThrow(/data.missing_dependency/);
    expect(registry.revision()).toBe(1);
    registry.applyChanges({
      replace: [upgraded, { ...dependent, dependencies: [{ id: "base", version: "2.0.0" }] }]
    });
    expect(registry.exportPack("base").version).toBe("2.0.0");
    expect(registry.revision()).toBe(2);
    registry.applyChanges({ remove: ["base", "dependent"] });
    expect(registry.snapshot().packs).toEqual([]);
  });

  it("allows absent optional dependencies but checks their version when present", () => {
    const registry = registryWithDefinitions();
    registry.registerPack({
      ...pack("optional"),
      dependencies: [{ id: "addon", version: "1", optional: true }]
    });
    expect(() => registry.registerPack({ ...pack("addon"), version: "2" })).toThrow(
      /data.dependency_version_mismatch/
    );
    registry.registerPack({ ...pack("addon"), version: "1" });
    registry.unregisterPack("addon");
    expect(registry.exportPack("optional").dependencies).toEqual([
      { id: "addon", version: "1", optional: true }
    ]);
  });

  it("keeps single registration strict and rejects ambiguous changes or missing packs", () => {
    const registry = registryWithDefinitions();
    const existing = pack("base", entry("base"));
    registry.registerPack(existing);
    expect(() => registry.registerPack(existing)).toThrow(/data.duplicate_pack/);
    expect(() => registry.replacePack(pack("missing"))).toThrow(/data.missing_pack/);
    expect(() => registry.unregisterPack("missing")).toThrow(/data.missing_pack/);
    expect(() => registry.applyChanges({ remove: ["base"], register: [existing] })).toThrow(
      /data.conflicting_change/
    );
    expect(() => registry.registerPack(pack("collision", entry("base")))).toThrow(
      /data.duplicate_document/
    );
    expect(registry.revision()).toBe(1);
    expect(registry.applyChanges({}).revision).toBe(1);
  });

  it("can transfer document ownership in one transaction without an implicit override policy", () => {
    const registry = registryWithDefinitions();
    registry.registerPack(pack("old", entry("shared")));
    registry.applyChanges({
      remove: ["old"],
      register: [pack("new", entry("shared", { value: 2 }))]
    });
    expect(registry.get("test.definition", "shared")).toMatchObject({
      sourcePackId: "new",
      data: { value: 2 }
    });
  });

  it("does not renormalize unchanged packs and retains their read model identity", () => {
    let calls = 0;
    const registry = registryWithDefinitions({
      normalize: (value) => {
        calls += 1;
        return value;
      }
    });
    registry.registerPack(pack("first", entry("first")));
    const original = registry.get("test.definition", "first");
    registry.registerPack(pack("second", entry("second")));
    registry.replacePack(pack("second", entry("second", { value: 2 })));
    registry.unregisterPack("second");
    expect(calls).toBe(3);
    expect(registry.get("test.definition", "first")).toBe(original);
  });

  it("rolls back thrown hooks, including failures during index construction", () => {
    for (const stage of ["normalize", "validate", "references", "index"] as const) {
      let fail = false;
      const reject = () => {
        if (fail) throw new Error(`${stage} failed`);
      };
      const registry = registryWithDefinitions({
        normalize: (value) => {
          if (stage === "normalize") reject();
          return value;
        },
        validate: () => {
          if (stage === "validate") reject();
          return [];
        },
        references: () => {
          if (stage === "references") reject();
          return [];
        },
        indexes: [
          {
            id: "group",
            values: () => {
              if (stage === "index") reject();
              return ["old"];
            }
          }
        ]
      });
      registry.registerPack(pack("base", entry("base")));
      const before = registry.snapshot();
      fail = true;
      expect(() => registry.registerPack(pack("candidate", entry("candidate")))).toThrow(
        /data.hook_failed/
      );
      expect(registry.snapshot()).toEqual(before);
      expect(
        registry.query({ index: { id: "group", value: "old" } }).map((document) => document.id)
      ).toEqual(["base"]);
    }
  });

  it("rejects reentrant registry mutations during preview and commit", () => {
    const registry = registryWithDefinitions({
      normalize: (value) => {
        registry.clear();
        return value;
      }
    });
    const candidate = pack("candidate", entry("candidate"));
    expect(registry.validatePack(candidate).diagnostics).toMatchObject([
      { code: "data.reentrant_mutation" }
    ]);
    expect(() => registry.registerPack(candidate)).toThrow(/data.reentrant_mutation/);
    expect(registry.revision()).toBe(0);
    expect(registry.snapshot().packs).toEqual([]);
  });

  it("rejects unsupported patch instructions instead of silently ignoring them", () => {
    const registry = registryWithDefinitions();
    const validation = registry.validatePack({
      ...pack("patch"),
      patches: [{ target: "missing" }]
    });
    expect(validation.diagnostics).toMatchObject([
      { code: "data.unsupported_patch", path: "patches" }
    ]);
    expect(() => registry.registerPack({ ...pack("patch"), patches: [{}] })).toThrow(
      DataRegistryError
    );
    registry.registerPack({ ...pack("empty"), patches: [] });
  });

  it("clears all content atomically while retaining type definitions and monotonic revisions", () => {
    const registry = registryWithDefinitions();
    registry.registerPack(pack("base", entry("base")));
    registry.clear();
    registry.clear();
    expect(registry.snapshot()).toEqual({
      revision: 2,
      types: ["test.definition"],
      packs: [],
      documents: [],
      references: []
    });
    registry.registerPack(pack("base", entry("base")));
    expect(registry.revision()).toBe(3);
  });
});
