import { dataKeyIdentity } from "./data-key";
import { cloneDataValue } from "./data-value";
import { hasErrorDiagnostics } from "./diagnostics";
import { selectDocuments } from "./document-index";
import {
  createDataDuplicateTypeError,
  createDataMissingDocumentError,
  createDataMissingTypeError,
  createDataRegistryError
} from "./errors";
import { emptyDataState, prepareDataTransaction } from "./pack-transaction";
import { prepareTypeDefinition } from "./schema-migration";
import type {
  DataDocument,
  DataId,
  DataMutationOptions,
  DataPack,
  DataPackValidation,
  DataQuery,
  DataRegistry,
  DataRegistryChangeResult,
  DataRegistryChanges,
  DataSnapshot,
  DataTypeDefinition,
  DataTypeId
} from "./types";

export function createDataRegistry(): DataRegistry {
  const types = new Map<DataTypeId, DataTypeDefinition>();
  let state = emptyDataState();
  let revision = 0;
  let evaluating = false;

  const assertWritable = (): void => {
    if (evaluating) {
      throw createDataRegistryError(
        "data.reentrant_mutation",
        "Data callbacks cannot mutate the registry during validation or commit",
        []
      );
    }
  };
  const requireType = <T = unknown>(type: DataTypeId): DataTypeDefinition<T> => {
    const definition = types.get(type);
    if (!definition) {
      throw createDataMissingTypeError(type);
    }
    return definition as DataTypeDefinition<T>;
  };
  const getDocument = <T = unknown>(type: DataTypeId, id: DataId): DataDocument<T> => {
    const document = state.documents.get(dataKeyIdentity({ type, id }));
    if (!document) {
      throw createDataMissingDocumentError(type, id);
    }
    return document as DataDocument<T>;
  };
  const evaluate = (
    changes: DataRegistryChanges,
    options: DataMutationOptions,
    commit: boolean,
    errorCode = "data.invalid_changes"
  ): DataRegistryChangeResult => {
    assertWritable();
    evaluating = true;
    try {
      const transaction = prepareDataTransaction(state, types, changes, options);
      const result: DataRegistryChangeResult = {
        ...transaction.validation,
        revision,
        registered: transaction.changes.register.map((pack) => pack.id),
        replaced: transaction.changes.replace.map((pack) => pack.id),
        removed: [...transaction.changes.remove]
      };
      if (commit) {
        if (hasErrorDiagnostics(result.diagnostics)) {
          throw createDataRegistryError(errorCode, "Invalid data pack changes", result.diagnostics);
        }
        if (result.registered.length || result.replaced.length || result.removed.length) {
          state = transaction.state;
          result.revision = ++revision;
        }
      }
      return result;
    } finally {
      evaluating = false;
    }
  };
  const singlePack = (
    pack: DataPack,
    options: DataMutationOptions,
    commit: boolean
  ): DataPackValidation => {
    const { diagnostics, documents, references } = evaluate(
      { register: [pack] },
      options,
      commit,
      "data.invalid_pack"
    );
    return { diagnostics, documents, references };
  };

  return {
    registerType(definition) {
      assertWritable();
      const prepared = prepareTypeDefinition(definition);
      if (types.has(prepared.type)) {
        throw createDataDuplicateTypeError(prepared.type);
      }
      types.set(prepared.type, prepared as DataTypeDefinition);
    },
    hasType(type) {
      return types.has(type);
    },
    type(type) {
      return requireType(type);
    },
    types() {
      return [...types.values()];
    },
    validatePack(pack, options = {}) {
      return singlePack(pack, options, false);
    },
    registerPack(pack, options = {}) {
      return singlePack(pack, options, true);
    },
    registerPacks(packs, options = {}) {
      return evaluate({ register: packs }, options, true);
    },
    replacePack(pack, options = {}) {
      return evaluate({ replace: [pack] }, options, true);
    },
    unregisterPack(packId) {
      return evaluate({ remove: [packId] }, {}, true);
    },
    applyChanges(changes, options = {}) {
      return evaluate(changes, options, true);
    },
    validateChanges(changes, options = {}) {
      return evaluate(changes, options, false);
    },
    exportPack(packId) {
      const materialized = state.packs.get(packId);
      if (!materialized) {
        throw createDataRegistryError("data.missing_pack", `Missing data pack: ${packId}`, []);
      }
      return cloneDataValue(materialized.pack);
    },
    revision() {
      return revision;
    },
    has(type, id) {
      return state.documents.has(dataKeyIdentity({ type, id }));
    },
    get<T = unknown>(type: DataTypeId, id: DataId) {
      return getDocument<T>(type, id);
    },
    getValue<T = unknown>(type: DataTypeId, id: DataId) {
      return getDocument<T>(type, id).data;
    },
    list<T = unknown>(type: DataTypeId) {
      requireType(type);
      return [...state.documents.values()].filter((document) => document.type === type) as Array<
        DataDocument<T>
      >;
    },
    query<T = unknown>(query: DataQuery) {
      return selectDocuments(query, state.documents, state.indexes) as Array<DataDocument<T>>;
    },
    references() {
      return state.graph.references();
    },
    referencesFrom(key) {
      return state.graph.referencesFrom(key);
    },
    referencesTo(key) {
      return state.graph.referencesTo(key);
    },
    snapshot(): DataSnapshot {
      return cloneDataValue({
        revision,
        types: [...types.keys()],
        packs: [...state.packs.keys()],
        documents: [...state.documents.values()],
        references: state.graph.references()
      });
    },
    clear() {
      assertWritable();
      if (state.packs.size) {
        state = emptyDataState();
        revision += 1;
      }
    }
  };
}
