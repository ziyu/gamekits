import * as fs from "fs/promises";
import * as path from "path";
import { SlotFiles } from "gamekits-nsh";
import { createNshPlatformSaveStore } from "@gamekits/platform-nsh";
import type { PlatformFileSaveStoreDiagnostic } from "@gamekits/save";

export const slotDirectory = "${dataDir}/field-instrument";

export function openSlotStore(
  directory = slotDirectory,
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
