import { createSaveError } from "./errors";
import type { SaveEnvelope, SaveMetadataPatch, SaveSlotMetadata, SaveSlotSummary } from "./types";

const fields = new Set(["label", "description", "playtimeMs", "screenshotAssetId", "tags"]);

export function createSaveSlotSummary(envelope: SaveEnvelope, bytes?: number): SaveSlotSummary {
  return {
    ...structuredClone(envelope.slot),
    createdAt: envelope.createdAt,
    updatedAt: envelope.updatedAt,
    formatVersion: envelope.formatVersion,
    gameVersion: envelope.gameVersion,
    ...(bytes === undefined ? {} : { bytes })
  };
}

export function applySaveMetadataPatch(
  original: SaveSlotMetadata,
  patch: SaveMetadataPatch
): SaveSlotMetadata {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) invalid("patch");
  const next = structuredClone(original);
  for (const [key, value] of Object.entries(patch)) {
    if (!fields.has(key)) invalid(key);
    if (value === undefined) continue;
    if (value === null) {
      delete next[key as keyof SaveMetadataPatch];
      continue;
    }
    if (key === "playtimeMs") {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) invalid(key);
      next.playtimeMs = value;
    } else if (key === "tags") {
      if (!Array.isArray(value) || value.length > 32) invalid(key);
      const tags = value.map((tag) => textValue(tag, key, 80));
      next.tags = [...new Set(tags)];
    } else if (key === "label") {
      next.label = textValue(value, key, 120);
    } else if (key === "description") {
      next.description = textValue(value, key, 2000, true);
    } else if (key === "screenshotAssetId") {
      next.screenshotAssetId = textValue(value, key, 512);
    }
  }
  return next;
}

function textValue(value: unknown, field: string, limit: number, empty = false): string {
  if (typeof value !== "string") invalid(field);
  const text = value.trim();
  const characters = [...text];
  if (
    (!empty && !text) ||
    characters.length > limit ||
    characters.some((character) => {
      const code = character.codePointAt(0)!;
      return code < 32 || code === 127;
    })
  ) {
    invalid(field);
  }
  return text;
}

function invalid(field: string): never {
  throw createSaveError("save.invalid_metadata", "Invalid save metadata", { field });
}
