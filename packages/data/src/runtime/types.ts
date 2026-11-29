export type DataTypeId = string;
export type DataId = string;

export type DataKey = {
  type: DataTypeId;
  id: DataId;
};

export type DataDiagnosticSeverity = "error" | "warning" | "info";

export type DataDiagnostic = {
  code: string;
  message: string;
  severity: DataDiagnosticSeverity;
  key?: DataKey;
  path?: string;
  sourcePackId?: string;
  details?: Record<string, unknown>;
};

export type DataPack = {
  id: string;
  version: string;
  namespace?: string;
  priority?: number;
  entries: DataPackEntry[];
  dependencies?: DataPackDependency[];
  patches?: unknown[];
  metadata?: Record<string, unknown>;
};

/** Availability constraints on the final registry, independent of loading order. */
export type DataPackDependency = {
  id: string;
  /** Exact publication version. Omit to accept any version; ranges are not interpreted. */
  version?: string;
  optional?: boolean;
};

export type DataPackEntry<T = unknown> = {
  type: DataTypeId;
  id: DataId;
  data: T;
  schemaVersion?: number;
  namespace?: string;
  priority?: number;
  tags?: string[];
  metadata?: Record<string, unknown>;
};

export type DataDocument<T = unknown> = {
  type: DataTypeId;
  id: DataId;
  data: T;
  schemaVersion?: number;
  sourcePackId?: string;
  namespace?: string;
  priority: number;
  tags: string[];
  metadata?: Record<string, unknown>;
};

export type DataDocumentInput<T> = {
  data: T;
  pack: DataPack;
  type: DataTypeId;
  path: string;
  entry?: DataPackEntry<T>;
};

export type DataTypeContext = {
  type: DataTypeId;
  pack: DataPack;
  path: string;
  entry?: DataPackEntry;
};

export type DataValidator<T> = (
  document: DataDocument<T>,
  context: DataTypeContext
) => DataDiagnostic[];

export type DataNormalizer<T> = (value: T, context: DataTypeContext) => T;

export type DataMigrationContext = DataTypeContext & {
  fromVersion: number;
  toVersion: number;
};

/** A synchronous, explicit upgrade from one schema version to the next. */
export type DataSchemaMigration = {
  from: number;
  to: number;
  migrate(value: unknown, context: DataMigrationContext): unknown;
};

export type DataReferenceTarget = {
  type: DataTypeId;
  id: DataId;
  path: string;
  optional?: boolean;
};

export type DataReference = {
  from: DataKey;
  to: DataKey;
  path: string;
  sourcePackId?: string;
  optional: boolean;
};

export type DataReferenceExtractor<T> = (
  document: DataDocument<T>,
  context: DataTypeContext
) => DataReferenceTarget[];

export type DataIndexDefinition<T> = {
  id: string;
  values(document: DataDocument<T>): string[];
};

export type DataTypeDefinition<T = unknown> = {
  type: DataTypeId;
  /** Positive integer; unversioned definitions and entries use version 1. */
  schemaVersion?: number;
  migrations?: DataSchemaMigration[];
  getTags?: (value: T, context: DataTypeContext) => string[];
  getMetadata?: (value: T, context: DataTypeContext) => Record<string, unknown> | undefined;
  normalize?: DataNormalizer<T>;
  validate?: DataValidator<T>;
  references?: DataReferenceExtractor<T>;
  indexes?: Array<DataIndexDefinition<T>>;
  metadata?: Record<string, unknown>;
};

export type DataQuery = {
  type?: DataTypeId;
  tags?: string[];
  sourcePackId?: string;
  namespace?: string;
  index?: {
    id: string;
    value: string;
  };
};

export type DataSnapshot = {
  revision: number;
  types: DataTypeId[];
  packs: string[];
  documents: Array<DataDocument>;
  references: DataReference[];
};

export type DataMutationOptions = {
  /** Permit registered, consecutive schema upgrades. Defaults to false. */
  migrate?: boolean;
};

export type DataRegistryChanges = {
  register?: DataPack[];
  replace?: DataPack[];
  remove?: string[];
};

export type DataRegistryChangeResult = DataPackValidation & {
  /** Current committed revision; validation never advances it. */
  revision: number;
  registered: string[];
  replaced: string[];
  removed: string[];
};

export type DataPackValidation = {
  diagnostics: DataDiagnostic[];
  documents: Array<DataDocument>;
  references: DataReference[];
};

export type DataRegistry = {
  registerType<T>(definition: DataTypeDefinition<T>): void;
  hasType(type: DataTypeId): boolean;
  type<T = unknown>(type: DataTypeId): DataTypeDefinition<T>;
  types(): Array<DataTypeDefinition>;
  registerPack(pack: DataPack, options?: DataMutationOptions): DataPackValidation;
  validatePack(pack: DataPack, options?: DataMutationOptions): DataPackValidation;
  registerPacks(packs: DataPack[], options?: DataMutationOptions): DataRegistryChangeResult;
  replacePack(pack: DataPack, options?: DataMutationOptions): DataRegistryChangeResult;
  unregisterPack(packId: string): DataRegistryChangeResult;
  applyChanges(
    changes: DataRegistryChanges,
    options?: DataMutationOptions
  ): DataRegistryChangeResult;
  validateChanges(
    changes: DataRegistryChanges,
    options?: DataMutationOptions
  ): DataRegistryChangeResult;
  /** Independent, editable copy of a registered pack's normalized entries. */
  exportPack(packId: string): DataPack;
  revision(): number;
  has(type: DataTypeId, id: DataId): boolean;
  get<T = unknown>(type: DataTypeId, id: DataId): DataDocument<T>;
  getValue<T = unknown>(type: DataTypeId, id: DataId): T;
  list<T = unknown>(type: DataTypeId): Array<DataDocument<T>>;
  query<T = unknown>(query: DataQuery): Array<DataDocument<T>>;
  references(): DataReference[];
  referencesFrom(key: DataKey): DataReference[];
  referencesTo(key: DataKey): DataReference[];
  /** Independent, editable copy. Normal query/read APIs return frozen read models. */
  snapshot(): DataSnapshot;
  clear(): void;
};

export type DataRef<TType extends DataTypeId = DataTypeId> = {
  type: TType;
  id: DataId;
};

export type ExternalDataReference = {
  category: "data" | "asset" | "custom";
  target: string;
  path?: string;
  metadata?: Record<string, unknown>;
};
