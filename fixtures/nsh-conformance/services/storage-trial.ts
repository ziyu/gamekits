import { createIndexedDbSaveStore } from "@gamekits/save-indexeddb";
import {
  createJsonSaveCodec,
  createSaveManager,
  createSaveSectionMigrationRegistry,
  type SaveEnvelope
} from "@gamekits/save";
// Loaded on a dedicated local verification page, not included in either app. Corrupt only this run's IDB.
export async function storageTrial(source: SaveEnvelope, action: "normal" | "quota", name: string) {
  const events: unknown[] = [],
    store = createIndexedDbSaveStore({ databaseName: name, onDiagnostic: (e) => events.push(e) }),
    codec = createJsonSaveCodec();
  const slot = action === "quota" ? "quota" : "A";
  let restored: unknown;
  const manager = createSaveManager({
    appId: source.appId,
    gameId: source.gameId,
    gameVersion: "1",
    formatVersion: "1",
    store,
    codec,
    sectionMigrations: createSaveSectionMigrationRegistry([
      {
        id: "v1",
        sectionId: "field.instrument",
        from: "1",
        to: "2",
        migrate(s) {
          return { ...s, version: "2", data: { ...(s.data as object), volume: 0.4, muted: false } };
        }
      }
    ])
  });
  manager.registerContributor({
    id: "field.instrument",
    version: "2",
    required: true,
    capture: () => source.payload.sections["field.instrument"]!,
    restore(_, s) {
      restored = s.data;
    }
  });
  const result: Record<string, unknown> = {};
  const reject = async (f: () => Promise<unknown>) => {
    try {
      await f();
    } catch (e) {
      return String(e);
    }
    throw Error("Expected rejection");
  };
  const check = (ok: boolean, m: string) => {
    if (!ok) throw Error(m);
  };
  try {
    if (action === "quota") {
      await manager.load(slot);
      const prior = await manager.export(slot);
      const padding = new Uint8Array(2 << 20);
      for (let i = 0; i < padding.length; i += 4096)
        crypto.getRandomValues(padding.subarray(i, i + 4096));
      result.error = await reject(() => store.write(slot, padding, { id: slot }));
      check(
        events.some((e) => (e as { code: string }).code === "save.quota_exceeded"),
        "expected actual IDB quota failure"
      );
      check(
        (await manager.export(slot)).every((b, i) => b === prior[i]),
        "old quota slot lost"
      );
      return { result, events };
    }
    await manager.save("quota", { runtime: source.payload.runtime });
    await manager.save(slot, { runtime: source.payload.runtime });
    const writes = await Promise.all([
      manager.save(slot, { runtime: source.payload.runtime, metadata: { label: "first" } }),
      manager.save(slot, { runtime: source.payload.runtime, metadata: { label: "second" } })
    ]);
    result.writes = writes.map((w) => w.envelope.slot.label);
    check((await manager.inspect(slot)).envelope.slot.label === "second", "same-slot write order");
    const other = createIndexedDbSaveStore({ databaseName: name });
    try {
      await other.read(slot);
      await manager.save(slot, { runtime: source.payload.runtime, metadata: { label: "current" } });
      result.aborted = await reject(() => other.write(slot, Uint8Array.of(1), { id: slot }));
      check(
        (await manager.inspect(slot)).envelope.slot.label === "current",
        "failed transaction changed revision"
      );
    } finally {
      await other.dispose();
    }
    const legacy = structuredClone(source);
    legacy.slot.id = ".legacy";
    const s = legacy.payload.sections["field.instrument"]!;
    s.version = "1";
    delete (s.data as { volume?: number }).volume;
    delete (s.data as { muted?: boolean }).muted;
    await store.write(".legacy", await codec.encode(legacy), { id: ".legacy" });
    const migrated = await manager.load(".legacy");
    check(
      migrated.migrated && (restored as { volume: number }).volume === 0.4,
      "section migration"
    );
    result.migrated = migrated.envelope.payload.sections;
    await manager.delete(".legacy");
    const db = await new Promise<IDBDatabase>((yes, no) => {
      const r = indexedDB.open(name, 1);
      r.onsuccess = () => yes(r.result);
      r.onerror = () => no(r.error);
    });
    try {
      const damage = async (both: boolean) =>
        new Promise<void>((yes, no) => {
          const t = db.transaction("slots", "readwrite"),
            o = t.objectStore("slots"),
            r = o.get(slot);
          r.onsuccess = () => {
            const v = r.result;
            v.current.data = v.current.data.slice(0, 9);
            if (both) v.backup.data = v.backup.data.slice(0, 3);
            o.put(v);
          };
          t.oncomplete = () => yes();
          t.onabort = () => no(t.error);
        });
      await damage(false);
      result.backup = (await manager.load(slot)).envelope.slot.label;
      check(result.backup === "second", "backup selection");
      await damage(true);
      result.corrupt = await reject(() => manager.load(slot));
    } finally {
      db.close();
    }
    return { result, events };
  } finally {
    await store.dispose();
  }
}
