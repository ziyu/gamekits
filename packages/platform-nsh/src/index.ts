export {
  createNshFileSystem,
  createNshPath,
  createUnavailableNshFileSystem,
  defaultNshBaseDirs
} from "./file-system";
export { createNshPlatform, createNshPlatformSaveStore, createNshStorage } from "./platform";
export type {
  NshAppInfoLike,
  NshClipboardLike,
  NshDimensionsLike,
  NshFileSystemOptions,
  NshFsDirEntryLike,
  NshFsPromisesLike,
  NshLifecycleState,
  NshOsId,
  NshPathLike,
  NshPlatformEvent,
  NshPlatformEventListener,
  NshPlatformOptions,
  NshPlatformRuntime,
  NshSlotStoreOptions,
  NshStorageLike
} from "./types";
