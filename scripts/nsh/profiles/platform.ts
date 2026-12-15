import {
  Clipboard,
  Storage,
  cleanup,
  effect,
  lifecycle,
  pixelRatio,
  platform,
  untracked,
  windowSize
} from "nsh";
import { windowState } from "nsh/desktop";
import { createNshPlatform, createNshWindowObserver } from "@gamekits/platform-nsh";
import { appInfo, permissions, files } from "@gamekits/nsh-profile/target";

export function createTargetPlatform() {
  const runtime = createNshPlatform({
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
  const update = createNshWindowObserver(runtime);
  effect(() => {
    const state = lifecycle();
    const window = windowState();
    const size = { ...windowSize(), scale: pixelRatio() };
    untracked(() => update(state, window, size));
  });
  cleanup(() => runtime.dispose());
  return runtime;
}
