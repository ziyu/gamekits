import { cloneDataValue, DataValueError, freezeDataValue } from "./data-value";
import { DataRegistryError } from "./errors";
import { migrateEntry } from "./schema-migration";
import type {
  DataDiagnostic,
  DataDocument,
  DataMutationOptions,
  DataPack,
  DataPackEntry,
  DataReference,
  DataTypeContext,
  DataTypeDefinition
} from "./types";

export type MaterializedDataPack = {
  pack: DataPack;
  documents: DataDocument[];
  documentPaths: string[];
  references: DataReference[];
};

export function materializeDataPack(
  pack: DataPack,
  types: ReadonlyMap<string, DataTypeDefinition>,
  options: DataMutationOptions,
  diagnostics: DataDiagnostic[]
): MaterializedDataPack | undefined {
  // The transaction captures and freezes every input pack before invoking any hook.
  if (!Array.isArray(pack.entries)) {
    diagnostics.push({
      code: "data.invalid_entries",
      message: "Data pack entries must be an array",
      severity: "error",
      sourcePackId: pack.id,
      path: "entries"
    });
    return undefined;
  }
  if (pack.patches !== undefined && !Array.isArray(pack.patches)) {
    diagnostics.push({
      code: "data.invalid_patches",
      message: "Data pack patches must be an array",
      severity: "error",
      sourcePackId: pack.id,
      path: "patches"
    });
  } else if (pack.patches && pack.patches.length > 0) {
    diagnostics.push({
      code: "data.unsupported_patch",
      message: "Apply patches in the importer and submit explicit pack replacements",
      severity: "error",
      sourcePackId: pack.id,
      path: "patches"
    });
  }

  const documents: DataDocument[] = [];
  const documentPaths: string[] = [];
  const references: DataReference[] = [];
  const entries: DataPackEntry[] = [];
  for (const [index, entry] of pack.entries.entries()) {
    const path = `entries[${index}]`;
    const type = entry?.type;
    const definition = types.get(type);
    if (!definition) {
      const diagnostic: DataDiagnostic = {
        code: "data.unknown_type",
        message: `Unknown data type: ${type}`,
        severity: "error",
        path,
        sourcePackId: pack.id,
        details: { entryType: type, entryId: entry?.id }
      };
      if (entry?.id) {
        diagnostic.key = { type, id: entry.id };
      }
      diagnostics.push(diagnostic);
      continue;
    }
    if (typeof entry.id !== "string" || entry.id.length === 0) {
      diagnostics.push({
        code: "data.missing_id",
        message: `Missing id for data document: ${type}`,
        severity: "error",
        path,
        sourcePackId: pack.id,
        details: { entryType: type }
      });
      continue;
    }

    const context = Object.freeze({ type, pack, path, entry });
    let stage = "migration";
    try {
      const migrated = migrateEntry(entry, definition, context, options);
      stage = "normalize";
      let data = migrated.data;
      if (definition.normalize) {
        const mutable = cloneDataValue(data);
        data = cloneDataValue(definition.normalize(mutable, context) ?? mutable);
      }
      freezeDataValue(data);
      const normalizedEntry: DataPackEntry = { ...entry, data };
      if (migrated.schemaVersion !== undefined) {
        normalizedEntry.schemaVersion = migrated.schemaVersion;
      }
      // Also protect root byte values before metadata callbacks receive entry.data.
      freezeDataValue(normalizedEntry);
      stage = "metadata";
      const document = buildDocument(definition, normalizedEntry, context);
      documents.push(document);
      documentPaths.push(path);
      entries.push(normalizedEntry);
      stage = "validate";
      diagnostics.push(...cloneDataValue(definition.validate?.(document, context) ?? []));
      stage = "references";
      for (const target of definition.references?.(document, context) ?? []) {
        if (
          typeof target.type !== "string" ||
          !target.type ||
          typeof target.id !== "string" ||
          !target.id ||
          typeof target.path !== "string"
        ) {
          throw new Error("Reference targets require type, id, and path strings");
        }
        references.push(
          freezeDataValue({
            from: { type, id: entry.id },
            to: { type: target.type, id: target.id },
            path: target.path,
            sourcePackId: pack.id,
            optional: target.optional === true
          })
        );
      }
    } catch (error) {
      diagnostics.push({
        ...processingDiagnostic(error, pack.id, path, stage),
        key: { type, id: entry.id }
      });
    }
  }

  return {
    pack: freezeDataValue({ ...pack, entries }),
    documents,
    documentPaths,
    references
  };
}

function buildDocument(
  definition: DataTypeDefinition,
  entry: DataPackEntry,
  context: DataTypeContext
): DataDocument {
  const document: DataDocument = {
    type: entry.type,
    id: entry.id,
    data: entry.data,
    sourcePackId: context.pack.id,
    priority: entry.priority ?? context.pack.priority ?? 0,
    tags: [
      ...new Set([
        ...(definition.getTags?.(entry.data, context) ?? valueTags(entry.data)),
        ...(entry.tags ?? [])
      ])
    ]
  };
  const namespace = entry.namespace ?? context.pack.namespace;
  if (namespace) {
    document.namespace = namespace;
  }
  if (entry.schemaVersion !== undefined) {
    document.schemaVersion = entry.schemaVersion;
  }
  const base = definition.getMetadata?.(entry.data, context) ?? valueMetadata(entry.data);
  if (base || entry.metadata) {
    document.metadata = cloneDataValue({ ...base, ...entry.metadata });
  }
  return freezeDataValue(document);
}

function valueTags(value: unknown): string[] {
  if (typeof value !== "object" || value === null || !("tags" in value)) {
    return [];
  }
  return Array.isArray(value.tags)
    ? value.tags.filter((tag): tag is string => typeof tag === "string")
    : [];
}

function valueMetadata(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || !("metadata" in value)) {
    return undefined;
  }
  return typeof value.metadata === "object" && value.metadata !== null
    ? (value.metadata as Record<string, unknown>)
    : undefined;
}

export function processingDiagnostic(
  error: unknown,
  sourcePackId: string,
  path: string,
  stage: string
): DataDiagnostic {
  return {
    code:
      error instanceof DataRegistryError
        ? error.code
        : error instanceof DataValueError
          ? "data.invalid_value"
          : "data.hook_failed",
    message: error instanceof Error ? error.message : String(error),
    severity: "error",
    sourcePackId,
    path,
    details: {
      stage,
      ...(error instanceof DataValueError ? { valuePath: error.path } : {})
    }
  };
}
