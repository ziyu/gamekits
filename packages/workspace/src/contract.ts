export type WorkspaceManifest = {
  schemaVersion: 1;
  id: string;
  name: string;
  packRoots: string[];
  assetRoots: string[];
  metadata?: Record<string, unknown>;
};

export type WorkspaceCapabilities = {
  read: boolean;
  write: boolean;
  remove: boolean;
  watch: boolean;
  atomicReplace: boolean;
  /** The HTTP authority coordinates clients; direct directory handles coordinate one provider only. */
  conflictScope: "authority" | "provider";
};

export type WorkspaceConnection = {
  manifest: WorkspaceManifest;
  revision: string;
  capabilities: WorkspaceCapabilities;
};

export type WorkspaceEntry = {
  path: string;
  kind: "file" | "directory";
  revision?: string;
  size?: number;
};

export type WorkspaceFile = { path: string; bytes: Uint8Array; revision: string };
export type WorkspaceTextFile = { path: string; text: string; revision: string };
export type WorkspaceWriteOptions = {
  /** null means create only; a string must match the current file's content revision. */
  expectedRevision: string | null;
};
export type WorkspaceWriteResult = { path: string; revision: string };
export type WorkspaceChange = {
  path: string;
  kind: "created" | "updated" | "deleted";
  revision: string | null;
};
export type WorkspaceEvent =
  | { type: "change"; revision: string; changes: WorkspaceChange[]; reset?: boolean }
  | { type: "disconnect"; error?: unknown }
  | { type: "error"; error: unknown };
export type WorkspaceListener = (event: WorkspaceEvent) => void;

/** An I/O boundary. Data documents belong to the native GameKits DataRegistry. */
export type WorkspaceProvider = {
  readonly id: string;
  connect(): Promise<WorkspaceConnection>;
  refresh(): Promise<WorkspaceConnection>;
  list(path?: string): Promise<WorkspaceEntry[]>;
  read(path: string): Promise<WorkspaceFile>;
  readText(path: string): Promise<WorkspaceTextFile>;
  write(
    path: string,
    bytes: Uint8Array,
    options: WorkspaceWriteOptions
  ): Promise<WorkspaceWriteResult>;
  writeText(
    path: string,
    text: string,
    options: WorkspaceWriteOptions
  ): Promise<WorkspaceWriteResult>;
  remove(path: string, options: WorkspaceWriteOptions): Promise<void>;
  subscribe(listener: WorkspaceListener): () => void;
  assetUrl(path: string, revision?: string): string;
  disconnect(): Promise<void>;
};
