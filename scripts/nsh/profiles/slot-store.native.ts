import * as fs from "fs/promises";
import * as path from "path";
import { SlotFiles } from "gamekits-nsh";
import { createPlatformFileSaveStore } from "@gamekits/save";
import type { PlatformFileSystem } from "@gamekits/platform-core";
export const slotDirectory = "${dataDir}/field-instrument";
export function openSlotStore() {
  const files: PlatformFileSystem = {
    readText: (p) => fs.readFile(p, "utf8"),
    writeText: (p, s) => fs.writeFile(p, s),
    readBinary: (p) => fs.readFile(p),
    writeBinary: (p, b) => fs.writeFile(p, b),
    async exists(p) {
      try {
        await fs.lstat(p);
        return true;
      } catch (error) {
        if ((error as { code?: string }).code === "ENOENT") return false;
        throw error;
      }
    },
    remove: (p) => fs.unlink(p),
    async createDir(p, o) {
      await fs.mkdir(p, { recursive: o?.recursive ?? false, mode: 0o700 });
    },
    async listDir(p) {
      const entries = await fs.readdir(p, { withFileTypes: true });
      return entries.map((e) => ({
        name: e.name,
        path: path.join(p, e.name),
        isFile: !e.isDirectory(),
        isDirectory: e.isDirectory()
      }));
    },
    async replaceFile(src, dst) {
      SlotFiles.replace(src, dst);
    }
  };
  return createPlatformFileSaveStore({ fs: files, path, directory: slotDirectory });
}
