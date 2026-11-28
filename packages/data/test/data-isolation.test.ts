import { describe, expect, it } from "vitest";
import { createDataRegistry, DataReferenceGraph, type DataPack, type DataReference } from "../src";

type Definition = {
  nested: { value: number };
  tags: string[];
  metadata: { editor: { color: string } };
};

function fixture() {
  const registry = createDataRegistry();
  registry.registerType<Definition>({ type: "definition" });
  const data = { nested: { value: 1 }, tags: ["initial"], metadata: { editor: { color: "red" } } };
  const pack: DataPack = {
    id: "pack",
    version: "1",
    metadata: { source: { label: "source" } },
    entries: [{ type: "definition", id: "first", data, tags: ["entry"] }]
  };
  return { registry, data, pack };
}

describe("data read isolation", () => {
  it("owns copies of all input data while exposing stable, deeply frozen read models", () => {
    const { registry, data, pack } = fixture();
    const result = registry.registerPack(pack);
    data.nested.value = 99;
    data.tags.push("outside");
    data.metadata.editor.color = "blue";
    pack.entries[0]!.tags!.push("outside");
    pack.id = "renamed";
    const document = registry.get<Definition>("definition", "first");
    expect(document.data.nested.value).toBe(1);
    expect(document.tags).toEqual(["initial", "entry"]);
    expect(document.metadata).toEqual({ editor: { color: "red" } });
    expect(registry.getValue("definition", "first")).toBe(document.data);
    expect(registry.query({ type: "definition" })[0]).toBe(document);
    expect(result.documents[0]).toBe(document);
    expect(() => {
      document.data.nested.value = 10;
    }).toThrow(TypeError);
    expect(() => {
      document.tags.push("mutated");
    }).toThrow(TypeError);
    expect(() => {
      (document.metadata!.editor as { color: string }).color = "green";
    }).toThrow(TypeError);
    result.documents.length = 0;
    expect(registry.list("definition")).toHaveLength(1);
  });

  it("returns independent editable snapshots and pack exports suitable for editor drafts", () => {
    const { registry, pack } = fixture();
    registry.registerPack(pack);
    const before = registry.snapshot();
    const draft = registry.snapshot();
    (draft.documents[0]!.data as Definition).nested.value = 10;
    draft.documents[0]!.tags.push("draft");
    (draft.documents[0]!.metadata!.editor as { color: string }).color = "draft";
    draft.packs.length = 0;
    expect(registry.snapshot()).toEqual(before);
    const exported = registry.exportPack("pack");
    (exported.entries[0]!.data as Definition).nested.value = 20;
    (exported.metadata!.source as { label: string }).label = "draft";
    expect((registry.exportPack("pack").entries[0]!.data as Definition).nested.value).toBe(1);
    registry.replacePack(exported);
    expect(registry.getValue<Definition>("definition", "first").nested.value).toBe(20);
    expect((before.documents[0]!.data as Definition).nested.value).toBe(1);
    expect(before.revision).toBe(1);
  });

  it("does not let normalizers or validation mutate the caller's pack", () => {
    const { registry, pack } = fixture();
    const mutableRegistry = createDataRegistry();
    mutableRegistry.registerType<Definition>({
      type: "definition",
      normalize(value) {
        value.nested.value += 1;
        return value;
      }
    });
    mutableRegistry.validatePack(pack);
    mutableRegistry.registerPack(pack);
    expect((pack.entries[0]!.data as Definition).nested.value).toBe(1);
    expect(mutableRegistry.getValue<Definition>("definition", "first").nested.value).toBe(2);
    expect(registry.snapshot().documents).toEqual([]);
  });

  it("isolates type metadata and index descriptors from their registration inputs", () => {
    const registry = createDataRegistry();
    const metadata = { editor: { label: "original" } };
    const index = { id: "name", values: () => ["value"] };
    registry.registerType({ type: "definition", metadata, indexes: [index] });
    metadata.editor.label = "changed";
    index.id = "changed";
    registry.registerPack({
      id: "pack",
      version: "1",
      entries: [{ type: "definition", id: "id", data: {} }]
    });
    expect(registry.type("definition").metadata).toEqual({ editor: { label: "original" } });
    expect(registry.query({ index: { id: "name", value: "value" } })).toHaveLength(1);
    expect(() => {
      registry.type("definition").indexes![0]!.id = "other";
    }).toThrow(TypeError);
  });

  it("rejects unsupported mutable objects and cycles without retaining them", () => {
    const registry = createDataRegistry();
    registry.registerType({ type: "definition" });
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    const values = [
      new Map([["key", 1]]),
      new Date(),
      () => 1,
      cycle,
      {
        get value() {
          return 1;
        }
      }
    ];
    for (const data of values) {
      const pack = { id: "pack", version: "1", entries: [{ type: "definition", id: "id", data }] };
      expect(registry.validatePack(pack).diagnostics).toMatchObject([
        { code: "data.invalid_value" }
      ]);
      expect(() => registry.registerPack(pack)).toThrow(/data.invalid_value/);
    }
    expect(registry.revision()).toBe(0);
  });

  it("preserves ordinary optional fields and shared subvalues in editable snapshots", () => {
    const registry = createDataRegistry();
    registry.registerType({ type: "definition" });
    const common = { value: 1 };
    registry.registerPack({
      id: "pack",
      version: "1",
      entries: [
        {
          type: "definition",
          id: "id",
          data: { first: common, second: common, optional: undefined }
        }
      ]
    });
    const snapshot = registry.snapshot();
    const data = snapshot.documents[0]!.data as {
      first: { value: number };
      second: { value: number };
      optional?: number;
    };
    expect(data.first).toBe(data.second);
    expect(Object.hasOwn(data, "optional")).toBe(true);
    data.first.value = 9;
    expect(registry.getValue<{ first: { value: number } }>("definition", "id").first.value).toBe(1);
  });
});

describe("data identity and reference isolation", () => {
  it("keeps colon-containing type/id tuples and custom index names unambiguous", () => {
    const registry = createDataRegistry();
    registry.registerType({
      type: "a:b",
      indexes: [
        { id: "x:y", values: () => ["z"] },
        { id: "type", values: () => ["a"] }
      ]
    });
    registry.registerType({
      type: "a",
      indexes: [{ id: "x", values: () => ["y:z"] }],
      references: () => [{ type: "a:b", id: "c", path: "ref" }]
    });
    registry.registerPack({
      id: "pack",
      version: "1",
      entries: [
        { type: "a:b", id: "c", data: 1 },
        { type: "a", id: "b:c", data: 2 }
      ]
    });
    expect(registry.getValue("a:b", "c")).toBe(1);
    expect(registry.getValue("a", "b:c")).toBe(2);
    expect(registry.query({ type: "a" }).map((document) => document.data)).toEqual([2]);
    expect(
      registry.query({ index: { id: "x:y", value: "z" } }).map((document) => document.data)
    ).toEqual([1]);
    expect(
      registry.query({ index: { id: "x", value: "y:z" } }).map((document) => document.data)
    ).toEqual([2]);
    expect(registry.referencesFrom({ type: "a:b", id: "c" })).toEqual([]);
    expect(registry.referencesTo({ type: "a", id: "b:c" })).toEqual([]);
    expect(registry.referencesTo({ type: "a:b", id: "c" })).toHaveLength(1);
  });

  it("owns reference graph edges and exposes frozen edges through detached arrays", () => {
    const graph = new DataReferenceGraph();
    const reference: DataReference = {
      from: { type: "a", id: "one" },
      to: { type: "b", id: "two" },
      optional: false,
      path: "target"
    };
    graph.add(reference);
    reference.to.id = "changed";
    const results = graph.references();
    expect(results[0]!.to.id).toBe("two");
    expect(() => {
      results[0]!.to.id = "mutated";
    }).toThrow(TypeError);
    results.length = 0;
    expect(graph.references()).toHaveLength(1);
  });
});
