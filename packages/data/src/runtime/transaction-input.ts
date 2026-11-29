import { cloneDataValue, DataValueError, freezeDataValue } from "./data-value";
import type { DataDiagnostic, DataMutationOptions, DataPack } from "./types";

export type CapturedDataChanges = {
  register: DataPack[];
  replace: DataPack[];
  remove: string[];
};

/** Capture the whole command before invoking any user hook, including later packs and options. */
export function captureDataChanges(
  input: unknown,
  inputOptions: unknown,
  diagnostics: DataDiagnostic[]
): { changes: CapturedDataChanges; options: DataMutationOptions } | undefined {
  let value: unknown;
  let options: unknown;
  try {
    value = cloneDataValue(input);
    options = cloneDataValue(inputOptions);
  } catch (error) {
    const path = error instanceof DataValueError ? error.path : "$";
    const sourcePackId = sourcePackAtPath(input, path);
    diagnostics.push({
      code: "data.invalid_value",
      message: error instanceof Error ? error.message : String(error),
      severity: "error",
      path,
      ...(sourcePackId === undefined ? {} : { sourcePackId })
    });
    return undefined;
  }
  const reject = (
    code: string,
    message: string,
    path: string,
    pack?: Record<string, unknown>
  ): void => {
    diagnostics.push({
      code,
      message,
      severity: "error",
      path,
      ...(typeof pack?.id === "string" ? { sourcePackId: pack.id } : {})
    });
  };
  if (!isRecord(value)) {
    reject("data.invalid_changes", "Data changes must be an object", "$");
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (key !== "register" && key !== "replace" && key !== "remove") {
      reject("data.invalid_changes", `Unknown data change operation: ${key}`, key);
    }
  }
  if (!isRecord(options)) {
    reject("data.invalid_options", "Data mutation options must be an object", "options");
  } else {
    for (const key of Object.keys(options)) {
      if (key !== "migrate")
        reject("data.invalid_options", `Unknown data mutation option: ${key}`, `options.${key}`);
    }
    if (options.migrate !== undefined && typeof options.migrate !== "boolean") {
      reject("data.invalid_options", "The migrate option must be a boolean", "options.migrate");
    }
  }

  const changes: CapturedDataChanges = { register: [], replace: [], remove: [] };
  for (const operation of ["register", "replace", "remove"] as const) {
    const entries = value[operation];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) {
      reject("data.invalid_changes", `Data change ${operation} must be an array`, operation);
      continue;
    }
    for (const [index, entry] of entries.entries()) {
      const path = `${operation}[${index}]`;
      if (operation === "remove") {
        if (typeof entry !== "string" || !entry) {
          reject("data.missing_pack_id", "Pack removal requires a nonempty id", path);
        } else changes.remove.push(entry);
        continue;
      }
      if (!isRecord(entry)) {
        reject("data.invalid_pack", "A data pack must be an object", path);
        continue;
      }
      if (typeof entry.id !== "string" || !entry.id) {
        reject("data.missing_pack_id", "Data packs require an id", `${path}.id`, entry);
      }
      if (typeof entry.version !== "string" || !entry.version) {
        reject(
          "data.missing_pack_version",
          "Data packs require a publication version",
          `${path}.version`,
          entry
        );
      }
      if (!Array.isArray(entry.entries)) {
        reject(
          "data.invalid_entries",
          "Data pack entries must be an array",
          `${path}.entries`,
          entry
        );
      }
      changes[operation].push(entry as DataPack);
    }
  }
  if (diagnostics.length) return undefined;
  return {
    changes: freezeDataValue(changes),
    options: Object.freeze({ migrate: (options as DataMutationOptions).migrate === true })
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Read diagnostic identity without evaluating accessors on rejected input. */
function sourcePackAtPath(input: unknown, path: string): string | undefined {
  const match = /^\$\.(register|replace)\.(\d+)(?:\.|$)/.exec(path);
  if (!match) return undefined;
  try {
    const ownValue = (value: unknown, key: string): unknown =>
      value !== null && typeof value === "object"
        ? Object.getOwnPropertyDescriptor(value, key)?.value
        : undefined;
    const pack = ownValue(ownValue(input, match[1]!), match[2]!);
    const id = ownValue(pack, "id");
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
}
