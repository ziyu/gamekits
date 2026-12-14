import * as fs from "fs/promises";
import * as path from "path";
import { SlotFiles } from "gamekits-nsh";
import { createNshPlatformSaveStore } from "@gamekits/platform-nsh";
import type { PlatformFileSaveStoreDiagnostic } from "@gamekits/save";

import { dataDirectory } from "@gamekits/nsh-profile/target";

export function openSlotStore(
  directory = dataDirectory,
  onDiagnostic?: (event: PlatformFileSaveStoreDiagnostic) => void
) {
  return createNshPlatformSaveStore({
    fs,
    path,
    directory,
    replaceFile: (src, dst) => {
      SlotFiles.replace(src, dst);
    },
    onDiagnostic
  });
}
