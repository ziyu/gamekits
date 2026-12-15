import {
  createPlatformCapabilityRegistry,
  createPlatformServices,
  createPlatformUnsupportedError,
  PlatformAppServiceKey,
  PlatformClipboardServiceKey,
  PlatformDialogServiceKey,
  PlatformFileSystemServiceKey,
  PlatformPathServiceKey,
  PlatformPermissionsServiceKey,
  PlatformShellServiceKey,
  PlatformStorageServiceKey,
  PlatformWindowServiceKey,
  type PlatformCapabilityDescriptor,
  type PlatformCapabilityId,
  type PlatformPermissionState,
  type PlatformStorage
} from "@gamekits/platform-core";
import { createPlatformFileSaveStore, type SaveStore } from "@gamekits/save";
import { createNshFileSystem, createNshPath, createUnavailableNshFileSystem } from "./file-system";
import type {
  NshLifecycleState,
  NshPlatformEventListener,
  NshPlatformOptions,
  NshPlatformRuntime,
  NshSlotStoreOptions,
  NshStorageLike
} from "./types";

export function createNshStorage(delegate?: NshStorageLike | PlatformStorage): PlatformStorage {
  if (delegate && isPlatformStorage(delegate)) {
    return delegate;
  }
  const fallback = new Map<string, string>();
  const trackedKeys = new Set<string>();
  return {
    async getItem(key) {
      if (!delegate) return fallback.get(key);
      const raw = delegate.get
        ? await delegate.get(key)
        : delegate.getItem
          ? await delegate.getItem(key)
          : fallback.get(key);
      return raw ?? undefined;
    },
    async setItem(key, value) {
      trackedKeys.add(key);
      if (!delegate) {
        fallback.set(key, value);
        return;
      }
      if (delegate.set) {
        await delegate.set(key, value);
        return;
      }
      if (delegate.setItem) {
        await delegate.setItem(key, value);
        return;
      }
      fallback.set(key, value);
    },
    async removeItem(key) {
      trackedKeys.delete(key);
      if (!delegate) {
        fallback.delete(key);
        return;
      }
      if (delegate.remove) {
        await delegate.remove(key);
        return;
      }
      if (delegate.delete) {
        await delegate.delete(key);
        return;
      }
      if (delegate.removeItem) {
        await delegate.removeItem(key);
        return;
      }
      fallback.delete(key);
    },
    async clear() {
      if (!delegate) {
        fallback.clear();
        trackedKeys.clear();
        return;
      }
      if (delegate.clear) {
        await delegate.clear();
        trackedKeys.clear();
        return;
      }
      const keys = delegate.keys ? await delegate.keys() : [...trackedKeys];
      for (const key of keys) {
        await this.removeItem(key);
      }
      trackedKeys.clear();
    }
  };
}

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

export function createNshPlatform(options: NshPlatformOptions = {}): NshPlatformRuntime {
  const os = options.os ?? "native";
  const id = os === "web" ? "nsh-web" : `nsh-${os}`;
  const path = createNshPath(options.path);
  const hasFs = Boolean(options.fs || options.fsPromises);
  const fs =
    options.fs ??
    (options.fsPromises
      ? createNshFileSystem({
          fs: options.fsPromises,
          path,
          replaceFile: options.replaceFile,
          baseDirs: options.baseDirs
        })
      : createUnavailableNshFileSystem(id));
  const storage = createNshStorage(options.storage);
  const hasClipboard = Boolean(
    options.clipboard?.readText ||
    options.clipboard?.writeText ||
    options.clipboard?.getString ||
    options.clipboard?.setString
  );
  const hasShellOpen = Boolean(options.openUrl);
  const hasWindow = Boolean(options.dimensions || options.setTitle);

  const defaultPermission = (capability: PlatformCapabilityId): PlatformPermissionState => {
    switch (capability) {
      case "fs.read":
      case "fs.write":
        return hasFs ? "granted" : "unsupported";
      case "fs.atomic_replace":
        return fs.replaceFile ? "granted" : "unsupported";
      case "storage":
        return "granted";
      case "window":
        return hasWindow ? "granted" : "unsupported";
      case "clipboard":
        return hasClipboard ? "granted" : "unsupported";
      case "shell.open":
        return hasShellOpen ? "granted" : "unsupported";
      default:
        return "unsupported";
    }
  };

  const queryPermission = async (
    capability: PlatformCapabilityId
  ): Promise<PlatformPermissionState> =>
    options.queryPermission
      ? await options.queryPermission(capability)
      : defaultPermission(capability);

  const descriptors: PlatformCapabilityDescriptor[] = [
    { id: "storage", service: "platform.storage", description: "NSH key-value storage" },
    { id: "fs.read", service: "platform.fs", description: "NSH capability-scoped file reads" },
    { id: "fs.write", service: "platform.fs", description: "NSH capability-scoped file writes" },
    {
      id: "fs.atomic_replace",
      service: "platform.fs",
      description: "Same-directory synced atomic file replacement"
    },
    { id: "window", service: "platform.window", description: "NSH surface metrics and title" },
    { id: "clipboard", service: "platform.clipboard", description: "NSH system clipboard" },
    { id: "shell.open", service: "platform.shell", description: "NSH external URL open" },
    ...(options.extraCapabilities ?? [])
  ];

  const capabilities = createPlatformCapabilityRegistry({
    queryPermission,
    descriptors
  });

  let currentLifecycle: NshLifecycleState = "active";
  let lastSize = options.dimensions?.() ?? { width: 0, height: 0, scale: 1 };
  let observedSize = false;
  let window = { focused: true, visible: true, minimized: false };
  let disconnected = false;
  const listeners = new Set<NshPlatformEventListener>();

  const readAppInfo = () =>
    typeof options.appInfo === "function" ? options.appInfo() : options.appInfo;

  const windowService = {
    async setTitle(title: string) {
      if (!options.setTitle) {
        throw createPlatformUnsupportedError(id, "window", { operation: "setTitle" });
      }
      await options.setTitle(title);
    },
    async getSize() {
      const current = observedSize ? lastSize : (options.dimensions?.() ?? lastSize);
      return { width: current.width, height: current.height };
    },
    async setSize() {
      throw createPlatformUnsupportedError(id, "window", { operation: "setSize" });
    }
  };

  const dialog = {
    open: () => Promise.reject(createPlatformUnsupportedError(id, "dialog.open")),
    save: () => Promise.reject(createPlatformUnsupportedError(id, "dialog.save")),
    message: () => Promise.reject(createPlatformUnsupportedError(id, "dialog.message"))
  };

  const clipboard = {
    async readText() {
      const reader = options.clipboard?.readText ?? options.clipboard?.getString;
      if (!reader) throw createPlatformUnsupportedError(id, "clipboard", { operation: "readText" });
      return reader.call(options.clipboard);
    },
    async writeText(text: string) {
      const writer = options.clipboard?.writeText ?? options.clipboard?.setString;
      if (!writer) {
        throw createPlatformUnsupportedError(id, "clipboard", { operation: "writeText" });
      }
      await writer.call(options.clipboard, text);
    },
    async clear() {
      await clipboard.writeText("");
    }
  };

  const shell = {
    async open(target: string) {
      if (!options.openUrl) {
        throw createPlatformUnsupportedError(id, "shell.open", { target });
      }
      await options.openUrl(target);
    }
  };

  const permissions = {
    query: queryPermission
  };

  const app = {
    async name() {
      return readAppInfo()?.name ?? "GameKits NSH App";
    },
    async version() {
      return readAppInfo()?.version ?? undefined;
    }
  };

  const services = createPlatformServices(id, {
    fs,
    path,
    storage,
    window: windowService,
    dialog,
    clipboard,
    shell,
    permissions,
    app
  });

  const runtime: NshPlatformRuntime = {
    id,
    os,
    capabilities,
    services,
    lifecycleState: () => currentLifecycle,
    windowSnapshot: () => ({ ...window, ...lastSize }),
    emitEvent(event) {
      if (disconnected) return;
      if (event.type === "ready" || event.type === "resize") {
        observedSize = true;
        lastSize = event.size;
      } else if (event.type === "window") {
        window = event.window;
      } else if (event.type === "disconnect") {
        disconnected = true;
        currentLifecycle = "background";
        window = { ...window, focused: false, visible: false };
      } else if (event.type === "suspend") {
        currentLifecycle = event.state;
      } else if (event.type === "resume") {
        currentLifecycle = "active";
      }
      for (const listener of listeners) {
        listener(event);
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      runtime.emitEvent({ type: "disconnect" });
      listeners.clear();
    }
  };

  runtime.services.register(PlatformFileSystemServiceKey, runtime.services.fs);
  runtime.services.register(PlatformPathServiceKey, runtime.services.path);
  runtime.services.register(PlatformStorageServiceKey, runtime.services.storage);
  runtime.services.register(PlatformWindowServiceKey, runtime.services.window);
  runtime.services.register(PlatformDialogServiceKey, runtime.services.dialog);
  runtime.services.register(PlatformClipboardServiceKey, runtime.services.clipboard);
  runtime.services.register(PlatformShellServiceKey, runtime.services.shell);
  runtime.services.register(PlatformPermissionsServiceKey, runtime.services.permissions);
  runtime.services.register(PlatformAppServiceKey, runtime.services.app);

  return runtime;
}

function isPlatformStorage(value: NshStorageLike | PlatformStorage): value is PlatformStorage {
  return (
    typeof (value as PlatformStorage).getItem === "function" &&
    typeof (value as PlatformStorage).setItem === "function" &&
    typeof (value as PlatformStorage).removeItem === "function" &&
    typeof (value as PlatformStorage).clear === "function"
  );
}
