import * as fs from "fs/promises";
import * as path from "path";
import { SlotFiles } from "gamekits-nsh";
import { createNshPlatformSaveStore } from "@gamekits/platform-nsh";
import type { NshSaveProfileOptions, NshSaveProfileStore } from "./save-types";
export type { NshSaveProfileOptions, NshSaveProfileStore } from "./save-types";

export function createNshSaveStore(options: NshSaveProfileOptions): NshSaveProfileStore {
  const dir = `\${dataDir}/${options.namespace}`;
  const store = createNshPlatformSaveStore({
    fs,
    path,
    directory: dir,
    replaceFile: (src, dst) => {
      SlotFiles.replace(src, dst);
    },
    ...(options.onDiagnostic ? { onDiagnostic: options.onDiagnostic } : {})
  });
  return {
    kind: "file",
    store,
    async close() {}
  };
}
