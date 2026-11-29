import { dataKeyIdentity } from "./data-key";
import { processingDiagnostic } from "./pack-materialization";
import { dataKeyString } from "./reference-graph";
import type { DataDiagnostic, DataDocument, DataQuery, DataTypeDefinition } from "./types";

export type DataIndexes = Map<string, Set<string>>;

export function buildDataIndexes(
  documents: ReadonlyMap<string, DataDocument>,
  types: ReadonlyMap<string, DataTypeDefinition>,
  diagnostics: DataDiagnostic[]
): DataIndexes {
  const indexes: DataIndexes = new Map();
  const add = (category: string, id: string, value: string, key: string): void => {
    const indexKey = encodeIndex(category, id, value);
    const existing = indexes.get(indexKey);
    if (existing) {
      existing.add(key);
    } else {
      indexes.set(indexKey, new Set([key]));
    }
  };
  for (const [key, document] of documents) {
    add("builtin", "type", document.type, key);
    add("builtin", "sourcePackId", document.sourcePackId ?? "", key);
    add("builtin", "namespace", document.namespace ?? "", key);
    for (const tag of document.tags) {
      add("builtin", "tag", tag, key);
    }
    for (const index of types.get(document.type)?.indexes ?? []) {
      try {
        const values = index.values(document);
        if (!Array.isArray(values) || values.some((value) => typeof value !== "string")) {
          throw new Error("Index values must be strings");
        }
        for (const value of values) {
          add("custom", index.id, value, key);
        }
      } catch (error) {
        diagnostics.push({
          ...processingDiagnostic(
            error,
            document.sourcePackId ?? "",
            `indexes.${index.id}`,
            "index"
          ),
          key: { type: document.type, id: document.id }
        });
      }
    }
  }
  return indexes;
}

export function selectDocuments(
  query: DataQuery,
  documents: ReadonlyMap<string, DataDocument>,
  indexes: DataIndexes
): DataDocument[] {
  let keys: Set<string> | undefined;
  const intersect = (category: string, id: string, value: string): void => {
    const next = indexes.get(encodeIndex(category, id, value));
    keys = !next
      ? new Set()
      : keys
        ? new Set([...keys].filter((key) => next.has(key)))
        : new Set(next);
  };
  if (query.type !== undefined) {
    intersect("builtin", "type", query.type);
  }
  if (query.sourcePackId !== undefined) {
    intersect("builtin", "sourcePackId", query.sourcePackId);
  }
  if (query.namespace !== undefined) {
    intersect("builtin", "namespace", query.namespace);
  }
  for (const tag of query.tags ?? []) {
    intersect("builtin", "tag", tag);
  }
  if (query.index) {
    intersect("custom", query.index.id, query.index.value);
  }
  const results = keys
    ? [...keys].flatMap((key) => {
        const document = documents.get(key);
        return document ? [document] : [];
      })
    : [...documents.values()];
  return results.sort(
    (a, b) =>
      b.priority - a.priority ||
      dataKeyString(a).localeCompare(dataKeyString(b)) ||
      dataKeyIdentity(a).localeCompare(dataKeyIdentity(b))
  );
}

function encodeIndex(category: string, id: string, value: string): string {
  return JSON.stringify([category, id, value]);
}
