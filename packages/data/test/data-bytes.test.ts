import { describe, expect, it } from "vitest";
import { createDataRegistry, type DataPack, type DataTypeContext } from "../src";

type BinaryValue = { bytes: Uint8Array };

function pack(bytes: Uint8Array, id = "pack"): DataPack {
  return { id, version: "1", entries: [{ type: "binary", id, data: { bytes } }] };
}

describe("isolated Uint8Array data", () => {
  it("copies the bytes in an input view and preserves native byte/Blob compatibility", async () => {
    const registry = createDataRegistry();
    registry.registerType<BinaryValue>({ type: "binary" });
    const backing = new Uint8Array([9, 1, 2, 3, 8]);
    registry.registerPack(pack(backing.subarray(1, 4)));
    backing.fill(255);
    const value = registry.getValue<BinaryValue>("binary", "pack").bytes;
    expect(value).toBeInstanceOf(Uint8Array);
    expect(ArrayBuffer.isView(value)).toBe(true);
    expect([...value]).toEqual([1, 2, 3]);
    expect(value.byteOffset).toBe(0);
    expect(new Uint8Array(await new Blob([value]).arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3])
    );
  });

  it("protects every document read path and retained byte buffers", () => {
    const registry = createDataRegistry();
    registry.registerType<BinaryValue>({ type: "binary" });
    const result = registry.registerPack(pack(new Uint8Array([1, 2, 3])));
    const readers = [
      () => registry.get<BinaryValue>("binary", "pack").data.bytes,
      () => registry.getValue<BinaryValue>("binary", "pack").bytes,
      () => registry.list<BinaryValue>("binary")[0]!.data.bytes,
      () => registry.query<BinaryValue>({ type: "binary" })[0]!.data.bytes,
      () => (result.documents[0]!.data as BinaryValue).bytes
    ];
    for (const read of readers) {
      const retained = read();
      retained.fill(9);
      new Uint8Array(retained.buffer).fill(8);
      expect([...read()]).toEqual([1, 2, 3]);
      expect(ArrayBuffer.isView(read())).toBe(true);
    }
    const document = registry.get<BinaryValue>("binary", "pack");
    expect(registry.get("binary", "pack")).toBe(document);
    expect(() => {
      document.data.bytes = new Uint8Array([9]);
    }).toThrow(TypeError);
  });

  it("protects byte values at the entry/document root", () => {
    const registry = createDataRegistry();
    registry.registerType<Uint8Array>({ type: "binary" });
    const input = new Uint8Array([4, 5]);
    const result = registry.registerPack({
      id: "pack",
      version: "1",
      entries: [{ type: "binary", id: "pack", data: input }]
    });
    input[0] = 99;
    const readers = [
      () => registry.get<Uint8Array>("binary", "pack").data,
      () => registry.getValue<Uint8Array>("binary", "pack"),
      () => registry.list<Uint8Array>("binary")[0]!.data,
      () => registry.query<Uint8Array>({ type: "binary" })[0]!.data,
      () => result.documents[0]!.data as Uint8Array
    ];
    for (const read of readers) {
      const bytes = read();
      bytes[0] = 77;
      expect([...read()]).toEqual([4, 5]);
    }
  });

  it("isolates root bytes retained or mutated by every type hook and context", () => {
    const registry = createDataRegistry();
    const retained: Uint8Array[] = [];
    let context: DataTypeContext | undefined;
    const consume = (bytes: Uint8Array): void => {
      retained.push(bytes);
      bytes[0] = 99;
    };
    registry.registerType<Uint8Array>({
      type: "binary",
      normalize(value, current) {
        context = current;
        consume(current.entry!.data as Uint8Array);
        consume(current.pack.entries[0]!.data as Uint8Array);
        value[0] = 5;
        retained.push(value);
        return value;
      },
      getTags(value) {
        consume(value);
        return ["binary"];
      },
      getMetadata(value) {
        consume(value);
        return { format: "bytes" };
      },
      validate(document) {
        consume(document.data);
        return [];
      },
      references(document) {
        consume(document.data);
        return [];
      },
      indexes: [
        {
          id: "first-byte",
          values(document) {
            consume(document.data);
            return [String(document.data[0])];
          }
        }
      ]
    });
    const input = new Uint8Array([1, 2, 3]);
    registry.registerPack({
      id: "pack",
      version: "1",
      entries: [{ type: "binary", id: "pack", data: input }]
    });
    for (const bytes of retained) bytes.fill(0);
    expect([...registry.getValue<Uint8Array>("binary", "pack")]).toEqual([5, 2, 3]);
    expect([...(context!.entry!.data as Uint8Array)]).toEqual([1, 2, 3]);
    expect([...(context!.pack.entries[0]!.data as Uint8Array)]).toEqual([1, 2, 3]);
    expect([...input]).toEqual([1, 2, 3]);
    expect(registry.query({ index: { id: "first-byte", value: "5" } })).toHaveLength(1);
  });

  it("preserves rollback when an index hook mutates bytes of a retained pack and throws", () => {
    const registry = createDataRegistry();
    let fail = false;
    registry.registerType<BinaryValue>({
      type: "binary",
      indexes: [
        {
          id: "byte",
          values(document) {
            if (fail) {
              document.data.bytes[0] = 99;
              throw new Error("index failed after byte mutation");
            }
            return [String(document.data.bytes[0])];
          }
        }
      ]
    });
    registry.registerPack(pack(new Uint8Array([1, 2, 3])));
    const document = registry.get("binary", "pack");
    const before = registry.snapshot();
    fail = true;
    expect(() => registry.registerPack(pack(new Uint8Array([7]), "other"))).toThrow(/index failed/);
    expect(registry.snapshot()).toEqual(before);
    expect(registry.get("binary", "pack")).toBe(document);
    expect([...registry.getValue<BinaryValue>("binary", "pack").bytes]).toEqual([1, 2, 3]);
    expect(registry.query({ index: { id: "byte", value: "1" } })).toEqual([document]);
  });

  it("provides independent editable bytes in snapshots and exports, including byte arrays", () => {
    const registry = createDataRegistry();
    registry.registerType<{ values: Uint8Array[] }>({ type: "binary" });
    registry.registerPack({
      id: "pack",
      version: "1",
      entries: [{ type: "binary", id: "pack", data: { values: [new Uint8Array([1, 2])] } }]
    });
    const oldDocument = registry.get<{ values: Uint8Array[] }>("binary", "pack");
    oldDocument.data.values[0]![0] = 99;
    expect(oldDocument.data.values[0]![0]).toBe(1);
    const snapshot = registry.snapshot();
    const snapshotBytes = (snapshot.documents[0]!.data as { values: Uint8Array[] }).values[0]!;
    snapshotBytes[0] = 7;
    expect((snapshot.documents[0]!.data as { values: Uint8Array[] }).values[0]![0]).toBe(7);
    const draft = registry.exportPack("pack");
    const draftBytes = (draft.entries[0]!.data as { values: Uint8Array[] }).values[0]!;
    draftBytes[0] = 8;
    expect((draft.entries[0]!.data as { values: Uint8Array[] }).values[0]![0]).toBe(8);
    expect(ArrayBuffer.isView(snapshotBytes)).toBe(true);
    expect(ArrayBuffer.isView(draftBytes)).toBe(true);
    expect(oldDocument.data.values[0]![0]).toBe(1);
    registry.replacePack(draft);
    expect(registry.getValue<{ values: Uint8Array[] }>("binary", "pack").values[0]![0]).toBe(8);
    expect(oldDocument.data.values[0]![0]).toBe(1);
  });

  it("isolates preview bytes, migration inputs, and retained migration outputs", () => {
    const registry = createDataRegistry();
    let migrationInput: Uint8Array | undefined;
    registry.registerType<Uint8Array>({
      type: "binary",
      schemaVersion: 2,
      migrations: [
        {
          from: 1,
          to: 2,
          migrate(value) {
            migrationInput = value as Uint8Array;
            migrationInput[0] = 4;
            return migrationInput;
          }
        }
      ]
    });
    const input = new Uint8Array([1, 2]);
    const source = {
      id: "pack",
      version: "1",
      entries: [{ type: "binary", id: "pack", data: input }]
    };
    const preview = registry.validatePack(source, { migrate: true });
    (preview.documents[0]!.data as Uint8Array)[0] = 99;
    migrationInput!.fill(0);
    expect([...(preview.documents[0]!.data as Uint8Array)]).toEqual([4, 2]);
    expect([...input]).toEqual([1, 2]);
    expect(registry.revision()).toBe(0);
    registry.registerPack(source, { migrate: true });
    migrationInput!.fill(0);
    expect([...registry.getValue<Uint8Array>("binary", "pack")]).toEqual([4, 2]);
    expect(registry.exportPack("pack").entries[0]!.data).toBeInstanceOf(Uint8Array);
  });

  it("continues rejecting arbitrary accessors and unsupported native values", () => {
    const registry = createDataRegistry();
    registry.registerType({ type: "binary" });
    let getterCalls = 0;
    const accessor = Object.freeze({
      get bytes() {
        getterCalls += 1;
        return new Uint8Array([1]);
      }
    });
    for (const data of [
      accessor,
      new Uint16Array([1]),
      new ArrayBuffer(1),
      new Map([["byte", 1]])
    ]) {
      const source = { id: "pack", version: "1", entries: [{ type: "binary", id: "pack", data }] };
      expect(registry.validatePack(source).diagnostics).toMatchObject([
        { code: "data.invalid_value" }
      ]);
    }
    expect(getterCalls).toBe(0);
  });
});
