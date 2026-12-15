import type { SaveStore } from "@gamekits/save";

export type NshSaveProfileOptions = {
  namespace: string;
  maxSaveBytes?: number;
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
