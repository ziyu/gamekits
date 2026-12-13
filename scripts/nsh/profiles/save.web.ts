import { createMemorySaveStore, type SaveStore } from "@gamekits/save";
import { createIndexedDbSaveStore } from "@gamekits/save-indexeddb";

export type NshSaveProfileOptions = {
  namespace: string;
  onDiagnostic?: (event: {
    code: string;
    slotId?: string;
    message: string;
    cause?: unknown;
  }) => void;
};

export type NshSaveProfileStore = {
  readonly kind: "indexeddb" | "memory" | "file";
  readonly store: SaveStore;
  close(): Promise<void>;
};

export function createNshSaveStore(options: NshSaveProfileOptions): NshSaveProfileStore {
  if (typeof globalThis.indexedDB !== "undefined") {
    const store = createIndexedDbSaveStore({
      databaseName: `gamekits.nsh.${options.namespace}.saves.v1`,
      maxSaveBytes: 2 << 20,
      ...(options.onDiagnostic ? { onDiagnostic: options.onDiagnostic } : {})
    });
    return {
      kind: "indexeddb",
      store,
      async close() {
        await store.dispose();
      }
    };
  }
  return {
    kind: "memory",
    store: createMemorySaveStore(),
    async close() {}
  };
}
