import type {
  PlatformCapabilityDescriptor,
  PlatformCapabilityId,
  PlatformFileSystem,
  PlatformPermissionState,
  PlatformRuntime,
  PlatformStorage
} from "@gamekits/platform-core";
import type { PlatformFileSaveStoreDiagnostic } from "@gamekits/save";

export type NshOsId = "ios" | "android" | "macos" | "windows" | "linux" | "web" | (string & {});

export type NshLifecycleState = "active" | "inactive" | "background";

export type NshFsDirEntryLike = {
  name: string;
  isDirectory(): boolean;
};

export type NshFsPromisesLike = {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
  lstat(path: string): Promise<unknown>;
  unlink(path: string): Promise<void>;
  mkdir(path: string, options?: { recursive?: boolean; mode?: number }): Promise<unknown>;
  readdir(path: string, options: { withFileTypes: true }): Promise<NshFsDirEntryLike[]>;
};

export type NshPathLike = {
  join(...segments: string[]): string;
  dirname(path: string): string;
  basename(path: string): string;
  normalize(path: string): string;
};

export type NshStorageLike = {
  getItem?(key: string): string | null | undefined | Promise<string | null | undefined>;
  setItem?(key: string, value: string): void | Promise<void>;
  removeItem?(key: string): void | Promise<void>;
  clear?(): void | Promise<void>;
  get?(key: string): string | null | undefined | Promise<string | null | undefined>;
  set?(key: string, value: string): void | Promise<void>;
  delete?(key: string): void | Promise<void>;
  remove?(key: string): void | Promise<void>;
  keys?(): string[] | Promise<string[]>;
};

export type NshClipboardLike = {
  readText?(): Promise<string | undefined>;
  writeText?(text: string): Promise<void>;
  getString?(): Promise<string | undefined>;
  setString?(text: string): Promise<void>;
};

export type NshAppInfoLike = {
  readonly id?: string | null | undefined;
  readonly name?: string | null | undefined;
  readonly version?: string | null | undefined;
};

export type NshDimensionsLike = {
  width: number;
  height: number;
  scale?: number | undefined;
};

export type NshWindowState = {
  focused: boolean;
  visible: boolean;
  minimized: boolean;
};

export type NshPlatformEvent =
  | { type: "ready"; size: NshDimensionsLike }
  | { type: "resize"; size: NshDimensionsLike }
  | { type: "window"; window: NshWindowState }
  | { type: "disconnect" }
  | { type: "suspend"; state: Exclude<NshLifecycleState, "active"> }
  | { type: "resume"; state: "active" };

export type NshPlatformEventListener = (event: NshPlatformEvent) => void;

export type NshFileSystemOptions = {
  fs: NshFsPromisesLike;
  path?: NshPathLike | undefined;
  replaceFile?: ((source: string, destination: string) => void | Promise<void>) | undefined;
  baseDirs?: Partial<Record<string, string>> | undefined;
  dirMode?: number | undefined;
};

export type NshPlatformOptions = {
  os?: NshOsId | undefined;
  fs?: PlatformFileSystem | undefined;
  fsPromises?: NshFsPromisesLike | undefined;
  path?: NshPathLike | undefined;
  replaceFile?: ((source: string, destination: string) => void | Promise<void>) | undefined;
  baseDirs?: Partial<Record<string, string>> | undefined;
  storage?: NshStorageLike | PlatformStorage | undefined;
  clipboard?: NshClipboardLike | undefined;
  openUrl?: ((url: string) => Promise<{ opened?: boolean } | void>) | undefined;
  appInfo?: NshAppInfoLike | (() => NshAppInfoLike) | undefined;
  dimensions?: (() => NshDimensionsLike) | undefined;
  setTitle?: ((title: string) => void | Promise<void>) | undefined;
  queryPermission?:
    | ((
        capability: PlatformCapabilityId
      ) => PlatformPermissionState | Promise<PlatformPermissionState>)
    | undefined;
  extraCapabilities?: PlatformCapabilityDescriptor[] | undefined;
};

export type NshPlatformRuntime = PlatformRuntime & {
  readonly os: NshOsId;
  readonly lifecycleState: () => NshLifecycleState;
  windowSnapshot(): NshWindowState & NshDimensionsLike;
  emitEvent(event: NshPlatformEvent): void;
  subscribe(listener: NshPlatformEventListener): () => void;
  dispose(): void;
};

export type NshSlotStoreOptions = {
  fs: NshFsPromisesLike;
  path?: NshPathLike | undefined;
  replaceFile?: ((source: string, destination: string) => void | Promise<void>) | undefined;
  directory: string;
  onDiagnostic?: ((event: PlatformFileSaveStoreDiagnostic) => void) | undefined;
};
