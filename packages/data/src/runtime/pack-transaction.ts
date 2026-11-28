import { dataKeyIdentity } from "./data-key";
import { buildDataIndexes, type DataIndexes } from "./document-index";
import { materializeDataPack, type MaterializedDataPack } from "./pack-materialization";
import { DataReferenceGraph, dataKeyString } from "./reference-graph";
import { captureDataChanges, type CapturedDataChanges } from "./transaction-input";
import type {
  DataDiagnostic,
  DataDocument,
  DataMutationOptions,
  DataPack,
  DataPackValidation,
  DataRegistryChanges,
  DataTypeDefinition
} from "./types";

export type DataRegistryState = {
  packs: Map<string, MaterializedDataPack>;
  documents: Map<string, DataDocument>;
  graph: DataReferenceGraph;
  indexes: DataIndexes;
};

export function emptyDataState(): DataRegistryState {
  return {
    packs: new Map(),
    documents: new Map(),
    graph: new DataReferenceGraph(),
    indexes: new Map()
  };
}

export function prepareDataTransaction(
  current: DataRegistryState,
  types: ReadonlyMap<string, DataTypeDefinition>,
  input: DataRegistryChanges,
  inputOptions: DataMutationOptions
): { state: DataRegistryState; validation: DataPackValidation; changes: CapturedDataChanges } {
  const validation: DataPackValidation = { diagnostics: [], documents: [], references: [] };
  const diagnostics = validation.diagnostics;
  const captured = captureDataChanges(input, inputOptions, diagnostics);
  if (!captured) {
    return { state: current, validation, changes: { register: [], replace: [], remove: [] } };
  }
  const { changes, options } = captured;
  const packs = new Map(current.packs);
  const touched = new Set<string>();
  const claim = (id: string): boolean => {
    if (typeof id !== "string" || !id) {
      diagnostics.push(packDiagnostic("data.missing_pack_id", "Data packs require an id", id));
      return false;
    }
    if (touched.has(id)) {
      diagnostics.push(
        packDiagnostic("data.conflicting_change", `Multiple changes target data pack: ${id}`, id)
      );
      return false;
    }
    touched.add(id);
    return true;
  };
  for (const id of changes.remove ?? []) {
    if (!claim(id)) {
      continue;
    }
    if (!packs.delete(id)) {
      diagnostics.push(packDiagnostic("data.missing_pack", `Missing data pack: ${id}`, id));
    }
  }
  const receive = (pack: DataPack, mode: "register" | "replace"): void => {
    if (!claim(pack.id)) {
      return;
    }
    const exists = current.packs.has(pack.id);
    if (mode === "register" && exists) {
      diagnostics.push(
        packDiagnostic("data.duplicate_pack", `Duplicate data pack: ${pack.id}`, pack.id)
      );
      return;
    }
    if (mode === "replace" && !exists) {
      diagnostics.push(
        packDiagnostic("data.missing_pack", `Missing data pack to replace: ${pack.id}`, pack.id)
      );
      return;
    }
    if (typeof pack.version !== "string" || !pack.version) {
      diagnostics.push(
        packDiagnostic(
          "data.missing_pack_version",
          "Data packs require a publication version",
          pack.id
        )
      );
      return;
    }
    const materialized = materializeDataPack(pack, types, options, diagnostics);
    if (materialized) {
      packs.set(pack.id, materialized);
      validation.documents.push(...materialized.documents);
      validation.references.push(...materialized.references);
    }
  };
  for (const pack of changes.register ?? []) {
    receive(pack, "register");
  }
  for (const pack of changes.replace ?? []) {
    receive(pack, "replace");
  }

  const documents = new Map<string, DataDocument>();
  const graph = new DataReferenceGraph();
  for (const materialized of packs.values()) {
    validatePackDependencies(materialized.pack, packs, diagnostics);
    for (const [documentIndex, document] of materialized.documents.entries()) {
      const key = dataKeyIdentity(document);
      if (documents.has(key)) {
        diagnostics.push({
          ...packDiagnostic(
            "data.duplicate_document",
            `Duplicate data document: ${dataKeyString(document)}`,
            materialized.pack.id
          ),
          key: { type: document.type, id: document.id },
          path: materialized.documentPaths[documentIndex]!,
          details: {
            entryType: document.type,
            entryId: document.id,
            existingSourcePackId: documents.get(key)?.sourcePackId
          }
        });
      } else {
        documents.set(key, document);
      }
    }
    graph.addMany(materialized.references);
  }
  for (const reference of graph.references()) {
    if (reference.optional || documents.has(dataKeyIdentity(reference.to))) {
      continue;
    }
    const diagnostic: DataDiagnostic = {
      code: "data.missing_reference",
      message: `Missing referenced data document: ${dataKeyString(reference.to)}`,
      severity: "error",
      key: reference.from,
      path: reference.path,
      details: {
        entryType: reference.from.type,
        entryId: reference.from.id,
        targetType: reference.to.type,
        targetId: reference.to.id
      }
    };
    if (reference.sourcePackId) {
      diagnostic.sourcePackId = reference.sourcePackId;
    }
    diagnostics.push(diagnostic);
  }
  const indexes = buildDataIndexes(documents, types, diagnostics);
  return { state: { packs, documents, graph, indexes }, validation, changes };
}

function validatePackDependencies(
  pack: DataPack,
  packs: ReadonlyMap<string, MaterializedDataPack>,
  diagnostics: DataDiagnostic[]
): void {
  if (pack.dependencies === undefined) {
    return;
  }
  if (!Array.isArray(pack.dependencies)) {
    diagnostics.push({
      ...packDiagnostic("data.invalid_dependency", "Pack dependencies must be an array", pack.id),
      path: "dependencies"
    });
    return;
  }
  for (const [index, dependency] of pack.dependencies.entries()) {
    const path = `dependencies[${index}]`;
    if (
      !dependency ||
      typeof dependency.id !== "string" ||
      !dependency.id ||
      (dependency.version !== undefined &&
        (typeof dependency.version !== "string" || !dependency.version)) ||
      (dependency.optional !== undefined && typeof dependency.optional !== "boolean")
    ) {
      diagnostics.push({
        ...packDiagnostic("data.invalid_dependency", "Invalid data pack dependency", pack.id),
        path
      });
      continue;
    }
    const installed = packs.get(dependency.id);
    if (!installed && dependency.optional) {
      continue;
    }
    if (
      !installed ||
      (dependency.version !== undefined && dependency.version !== installed.pack.version)
    ) {
      diagnostics.push({
        ...packDiagnostic(
          installed ? "data.dependency_version_mismatch" : "data.missing_dependency",
          installed
            ? `Data pack ${dependency.id} must have exact version ${dependency.version}`
            : `Missing required data pack: ${dependency.id}`,
          pack.id
        ),
        path,
        details: {
          dependencyId: dependency.id,
          requiredVersion: dependency.version,
          actualVersion: installed?.pack.version
        }
      });
    }
  }
}

function packDiagnostic(code: string, message: string, sourcePackId: string): DataDiagnostic {
  return { code, message, severity: "error", sourcePackId };
}
