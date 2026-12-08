import {
  createMissingSlotError,
  createSaveError,
  type SaveSlotId,
  type SaveSlotSummary,
  type SaveStore
} from "@gamekits/save";
import type { WgpuNativeHostBridge } from "./types";

const SAFE_SLOT_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export type CreateNativeFileSaveStoreOptions = {
  bridge: () => WgpuNativeHostBridge | undefined;
};

export function assertValidNativeSaveSlotId(slotId: SaveSlotId): void {
  if (!slotId || slotId === "." || slotId === ".." || !SAFE_SLOT_ID_PATTERN.test(slotId)) {
    throw createSaveError(
      "save.invalid_slot_id",
      `Invalid save slot id '${slotId}': only [A-Za-z0-9._-] (1..64 chars) allowed`,
      { slotId }
    );
  }
}

/**
 * Native filesystem `SaveStore` backed by the Rust host's directory-isolated,
 * temp-file + fsync + rename atomic persistence primitives (`saveList` / `saveRead`
 * / `saveWrite` / `saveDelete`). Envelope format, validation, and migration remain
 * 100% inside `@gamekits/save`.
 */
export function createNativeFileSaveStore(options: CreateNativeFileSaveStoreOptions): SaveStore {
  const requireBridge = (): WgpuNativeHostBridge => {
    const bridge = options.bridge();
    if (
      !bridge ||
      !bridge.saveList ||
      !bridge.saveRead ||
      !bridge.saveWrite ||
      !bridge.saveDelete
    ) {
      throw createSaveError(
        "save.unsupported_file_commit",
        "Wgpu native host bridge does not expose native save storage primitives"
      );
    }
    return bridge;
  };

  return {
    async list(): Promise<SaveSlotSummary[]> {
      const bridge = requireBridge();
      const entries = bridge.saveList!();
      return entries.map((entry) => {
        let parsed: Partial<SaveSlotSummary> = {};
        try {
          parsed = JSON.parse(entry.metadataJson) as Partial<SaveSlotSummary>;
        } catch {
          parsed = {};
        }
        return {
          ...parsed,
          id: entry.slotId,
          bytes: parsed.bytes ?? entry.bytes
        };
      });
    },
    async read(slotId: SaveSlotId): Promise<Uint8Array> {
      assertValidNativeSaveSlotId(slotId);
      const bridge = requireBridge();
      const bytes = bridge.saveRead!(slotId);
      if (bytes === null || bytes === undefined) {
        throw createMissingSlotError(slotId);
      }
      return new Uint8Array(bytes);
    },
    async peek(slotId: SaveSlotId): Promise<Uint8Array> {
      assertValidNativeSaveSlotId(slotId);
      const bridge = requireBridge();
      const bytes = bridge.saveRead!(slotId);
      if (bytes === null || bytes === undefined) {
        throw createMissingSlotError(slotId);
      }
      return new Uint8Array(bytes);
    },
    async write(slotId: SaveSlotId, data: Uint8Array, metadata: SaveSlotSummary): Promise<void> {
      assertValidNativeSaveSlotId(slotId);
      const bridge = requireBridge();
      const normalizedMetadata: SaveSlotSummary = {
        ...metadata,
        id: slotId,
        bytes: data.byteLength
      };
      bridge.saveWrite!(slotId, data, JSON.stringify(normalizedMetadata));
    },
    async delete(slotId: SaveSlotId): Promise<void> {
      assertValidNativeSaveSlotId(slotId);
      const bridge = requireBridge();
      const removed = bridge.saveDelete!(slotId);
      if (!removed) {
        throw createMissingSlotError(slotId);
      }
    },
    async exists(slotId: SaveSlotId): Promise<boolean> {
      assertValidNativeSaveSlotId(slotId);
      const bridge = requireBridge();
      const bytes = bridge.saveRead!(slotId);
      return bytes !== null && bytes !== undefined;
    }
  };
}
