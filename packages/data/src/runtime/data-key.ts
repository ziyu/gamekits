import type { DataKey } from "./types";

/** Internal identity encoding; the public dataKeyString remains a readable label. */
export function dataKeyIdentity(key: DataKey): string {
  return JSON.stringify([key.type, key.id]);
}
