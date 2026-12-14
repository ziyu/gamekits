import { Clipboard, Storage, windowSize, platform } from "nsh";
import { createNshPlatform } from "@gamekits/platform-nsh";
import { appInfo, permissions, files } from "@gamekits/nsh-profile/target";

export function createTargetPlatform() {
  return createNshPlatform({
    os: platform.os,
    appInfo,
    dimensions: windowSize,
    ...files,
    storage: permissions.storage
      ? {
          get: (key: string) => Storage.getItem(key),
          set: (key: string, value: string) => Storage.setItem(key, value),
          remove: (key: string) => Storage.removeItem(key),
          clear: () => Storage.clear()
        }
      : undefined,
    clipboard: permissions.clipboard
      ? {
          readText: () => Clipboard.readText(),
          async writeText(text: string) {
            if ((await Clipboard.writeText(text)) === "failed")
              throw Error("Clipboard write failed");
          }
        }
      : undefined,
    queryPermission(id) {
      return permissions[id as keyof typeof permissions] === true ? "granted" : "unsupported";
    }
  });
}
