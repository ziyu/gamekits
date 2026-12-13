import {
  createMemorySaveStore,
  createPlatformStorageSaveStore,
  type SaveStore
} from "@gamekits/save";
import { createIndexedDbSaveStore } from "@gamekits/save-indexeddb";
import { createWebPlatform } from "@gamekits/platform-web";

export type NshSaveProfileOptions = {
  namespace: string;
  legacyStoragePrefix?: string | undefined;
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
  readonly legacyStore?: SaveStore;
  close(): Promise<void>;
};

export function createNshSaveStore(options: NshSaveProfileOptions): NshSaveProfileStore {
  const legacy =
    options.legacyStoragePrefix === undefined
      ? {}
      : {
          legacyStore: createPlatformStorageSaveStore({
            storage: createWebPlatform().services.storage,
            prefix: options.legacyStoragePrefix
          })
        };
  if (typeof globalThis.indexedDB !== "undefined") {
    const store = createIndexedDbSaveStore({
      databaseName: `gamekits.nsh.${options.namespace}.saves.v1`,
      maxSaveBytes: 2 << 20,
      ...(options.onDiagnostic ? { onDiagnostic: options.onDiagnostic } : {})
    });
    return {
      kind: "indexeddb",
      store,
      ...legacy,
      async close() {
        await store.dispose();
      }
    };
  }
  return {
    kind: "memory",
    store: createMemorySaveStore(),
    ...legacy,
    async close() {}
  };
}
