import {
  createNshFileSystem,
  createNshPath,
  type NshFsPromisesLike,
  type NshPathLike
} from "@gamekits/platform-nsh";
import {
  createPlatformFileSaveStore,
  type PlatformFileSaveStoreDiagnostic,
  type SaveStore
} from "@gamekits/save";

type NshSlotStoreOptions = {
  fs: NshFsPromisesLike;
  path?: NshPathLike | undefined;
  replaceFile?: ((source: string, destination: string) => void | Promise<void>) | undefined;
  directory: string;
  onDiagnostic?: ((event: PlatformFileSaveStoreDiagnostic) => void) | undefined;
};

export function createNshPlatformSaveStore(options: NshSlotStoreOptions): SaveStore {
  const path = createNshPath(options.path);
  const fs = createNshFileSystem({
    fs: options.fs,
    path,
    replaceFile: options.replaceFile
  });
  return createPlatformFileSaveStore({
    fs,
    path,
    directory: options.directory,
    onDiagnostic: options.onDiagnostic
  });
}
