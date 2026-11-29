import { cloneDataValue, freezeDataValue } from "./data-value";
import { createDataMissingTypeError, createDataRegistryError } from "./errors";
import type {
  DataMutationOptions,
  DataPackEntry,
  DataTypeContext,
  DataTypeDefinition
} from "./types";

export function prepareTypeDefinition<T>(definition: DataTypeDefinition<T>): DataTypeDefinition<T> {
  if (!definition.type) {
    throw createDataMissingTypeError("<unknown>");
  }
  const target = definition.schemaVersion === undefined ? 1 : definition.schemaVersion;
  const starts = new Set<number>();
  if (!isSchemaVersion(target)) {
    throw schemaError("data.invalid_schema_version", "Schema versions must be positive integers");
  }
  for (const step of definition.migrations ?? []) {
    if (
      !isSchemaVersion(step.from) ||
      step.to !== step.from + 1 ||
      step.to > target ||
      starts.has(step.from) ||
      typeof step.migrate !== "function"
    ) {
      throw schemaError(
        "data.invalid_migration",
        "Migrations must have unique starts and advance one version toward the declared schema"
      );
    }
    starts.add(step.from);
  }

  const prepared: DataTypeDefinition<T> = { ...definition };
  if (definition.metadata) {
    prepared.metadata = cloneDataValue(definition.metadata);
  }
  if (definition.indexes) {
    prepared.indexes = definition.indexes.map((index) => ({ ...index }));
  }
  if (definition.migrations) {
    prepared.migrations = definition.migrations.map((step) => ({ ...step }));
  }
  return freezeDataValue(prepared);
}

export function migrateEntry(
  entry: DataPackEntry,
  definition: DataTypeDefinition,
  context: DataTypeContext,
  options: DataMutationOptions
): { data: unknown; schemaVersion?: number } {
  let version = entry.schemaVersion === undefined ? 1 : entry.schemaVersion;
  const target = definition.schemaVersion === undefined ? 1 : definition.schemaVersion;
  if (!isSchemaVersion(version)) {
    throw schemaError("data.invalid_schema_version", "Schema versions must be positive integers");
  }
  if (version > target) {
    throw schemaError(
      "data.future_schema_version",
      `Entry schema ${version} exceeds supported schema ${target}`
    );
  }
  if (version < target && options.migrate !== true) {
    throw schemaError(
      "data.migration_required",
      `Entry schema ${version} requires explicit migration to ${target}`
    );
  }

  let data = version < target ? cloneDataValue(entry.data) : entry.data;
  while (version < target) {
    const step = definition.migrations?.find((candidate) => candidate.from === version);
    if (!step) {
      throw schemaError(
        "data.missing_migration",
        `Missing migration from schema ${version} to ${version + 1}`
      );
    }
    data = cloneDataValue(
      step.migrate(data, { ...context, fromVersion: step.from, toVersion: step.to })
    );
    version = step.to;
  }

  return definition.schemaVersion !== undefined || entry.schemaVersion !== undefined
    ? { data, schemaVersion: target }
    : { data };
}

function isSchemaVersion(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

function schemaError(code: string, message: string) {
  return createDataRegistryError(code, message, [{ code, message, severity: "error" }]);
}
