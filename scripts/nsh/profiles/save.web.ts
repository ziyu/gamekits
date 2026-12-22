import { createMemorySaveStore, createPlatformStorageSaveStore } from "@gamekits/save";
import { createIndexedDbSaveStore } from "@gamekits/save-indexeddb";
import { createWebPlatform } from "@gamekits/platform-web";

import type { NshSaveProfileOptions, NshSaveProfileStore } from "./save-types";
export type { NshSaveProfileOptions, NshSaveProfileStore } from "./save-types";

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
      maxSaveBytes: options.maxSaveBytes ?? 2 << 20,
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
