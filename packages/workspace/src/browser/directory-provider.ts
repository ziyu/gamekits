import type {
  WorkspaceCapabilities,
  WorkspaceConnection,
  WorkspaceEntry,
  WorkspaceEvent,
  WorkspaceListener,
  WorkspaceProvider,
  WorkspaceWriteOptions
} from "../contract.js";
import { WorkspaceConflictError, WorkspaceError } from "../errors.js";
import { parseWorkspaceManifest } from "../manifest.js";
import { assertWorkspacePath, isWorkspaceInternalName } from "../path.js";

export type BrowserDirectoryProviderOptions = {
  mode?: "read" | "readwrite";
  pollIntervalMs?: number;
  maxFileBytes?: number;
};
type IterableDirectory = FileSystemDirectoryHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  queryPermission?(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
};
type Snapshot = { revision: string; entries: Map<string, WorkspaceEntry> };
const queues = new WeakMap<FileSystemDirectoryHandle, Promise<unknown>>();

async function digest(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return (
    "sha256:" +
    Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")
  );
}
function browserFailure(error: unknown, path?: string): WorkspaceError {
  if (error instanceof WorkspaceError) return error;
  const name = (error as { name?: string } | null)?.name;
  const code =
    name === "NotFoundError"
      ? "workspace.not_found"
      : name === "NotAllowedError" || name === "SecurityError"
        ? "workspace.permission_denied"
        : "workspace.io";
  return new WorkspaceError(
    code,
    error instanceof Error ? error.message : String(error),
    path === undefined ? {} : { path }
  );
}

/**
 * Direct, user-selected browser directory. Cross-origin/tab atomic CAS requires
 * the shared HTTP authority; this provider explicitly advertises local scope.
 */
export function createBrowserDirectoryProvider(
  input: FileSystemDirectoryHandle,
  options: BrowserDirectoryProviderOptions = {}
): WorkspaceProvider {
  const root = input as IterableDirectory;
  const mode = options.mode ?? "readwrite";
  const pollIntervalMs = options.pollIntervalMs ?? 1000;
  const maxFileBytes = options.maxFileBytes ?? 64 * 1024 * 1024;
  if (
    root.kind !== "directory" ||
    !Number.isFinite(pollIntervalMs) ||
    pollIntervalMs < 10 ||
    !Number.isSafeInteger(maxFileBytes) ||
    maxFileBytes < 1
  ) {
    throw new WorkspaceError(
      "workspace.invalid_options",
      "Expected a directory handle and valid limits"
    );
  }
  const capabilities: WorkspaceCapabilities = {
    read: true,
    write: mode === "readwrite",
    remove: mode === "readwrite",
    watch: true,
    atomicReplace: false,
    conflictScope: "provider"
  };
  let active = false,
    snapshot: Snapshot | undefined;
  let generation = 0;
  let scanning: Promise<Snapshot> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<WorkspaceListener>();
  const objectUrls = new Map<string, string>();
  const latestAssets = new Map<string, string>();

  function emit(event: WorkspaceEvent): void {
    const current = Array.from(listeners);
    for (const listener of current) {
      try {
        listener(event);
      } catch {
        /* Preserve the provider. */
      }
    }
  }
  async function directory(path: string, create = false): Promise<IterableDirectory> {
    assertWorkspacePath(path, true);
    let handle = root;
    for (const part of path ? path.split("/") : []) {
      handle = (await handle.getDirectoryHandle(part, { create })) as IterableDirectory;
    }
    return handle;
  }
  async function fileHandle(path: string, create = false): Promise<FileSystemFileHandle> {
    assertWorkspacePath(path);
    const parts = path.split("/"),
      name = parts.pop()!;
    return (await directory(parts.join("/"), create)).getFileHandle(name, { create });
  }
  async function read(path: string, prepareUrl = false) {
    try {
      const file = await (await fileHandle(path)).getFile();
      if (file.size > maxFileBytes)
        throw new WorkspaceError("workspace.too_large", "File exceeds the configured size limit", {
          path
        });
      const bytes = new Uint8Array(await file.arrayBuffer()),
        revision = await digest(bytes);
      if (prepareUrl) {
        const key = path + "\0" + revision;
        if (!objectUrls.has(key))
          objectUrls.set(key, URL.createObjectURL(new Blob([bytes], { type: file.type })));
        latestAssets.set(path, revision);
      }
      return { path, bytes, revision };
    } catch (error) {
      throw browserFailure(error, path);
    }
  }
  async function scan(): Promise<Snapshot> {
    if (scanning) return scanning;
    scanning = (async () => {
      const entries = new Map<string, WorkspaceEntry>();
      async function visit(handle: IterableDirectory, prefix: string): Promise<void> {
        const children: Array<[string, FileSystemHandle]> = [];
        for await (const child of handle.entries()) children.push(child);
        children.sort(([a], [b]) => a.localeCompare(b));
        for (const [name, child] of children) {
          if (isWorkspaceInternalName(name)) continue;
          const path = prefix ? prefix + "/" + name : name;
          if (child.kind === "directory") {
            entries.set(path, { path, kind: "directory" });
            await visit(child as IterableDirectory, path);
          } else {
            const file = await read(path);
            entries.set(path, {
              path,
              kind: "file",
              revision: file.revision,
              size: file.bytes.byteLength
            });
          }
        }
      }
      await visit(root, "");
      const next = {
        entries,
        revision: await digest(new TextEncoder().encode(JSON.stringify([...entries.values()])))
      };
      if (snapshot && next.revision !== snapshot.revision) {
        const changes: Extract<WorkspaceEvent, { type: "change" }>["changes"] = [];
        for (const [path, entry] of entries) {
          const old = snapshot.entries.get(path);
          if (!old || old.kind !== entry.kind || old.revision !== entry.revision) {
            changes.push({
              path,
              kind: old ? "updated" : "created",
              revision: entry.revision ?? null
            });
          }
        }
        for (const path of snapshot.entries.keys()) {
          if (!entries.has(path)) changes.push({ path, kind: "deleted", revision: null });
        }
        snapshot = next;
        emit({ type: "change", revision: next.revision, changes });
      } else snapshot = next;
      return next;
    })()
      .catch((error: unknown) => {
        throw browserFailure(error);
      })
      .finally(() => {
        scanning = undefined;
      });
    return scanning;
  }
  function schedule(): void {
    if (timer || !active || !listeners.size) return;
    timer = setTimeout(() => {
      timer = undefined;
      void scan()
        .catch((error: unknown) => emit({ type: "error", error }))
        .finally(schedule);
    }, pollIntervalMs);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
  }
  async function refresh(): Promise<WorkspaceConnection> {
    const next = await scan();
    return {
      manifest: parseWorkspaceManifest((await provider.readText("workspace.json")).text),
      revision: next.revision,
      capabilities: { ...capabilities }
    };
  }
  async function actualRevision(path: string): Promise<string | null> {
    try {
      return (await read(path)).revision;
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === "workspace.not_found") return null;
      throw error;
    }
  }
  async function verify(path: string, expected: string | null): Promise<void> {
    const actual = await actualRevision(path);
    if (actual !== expected) throw new WorkspaceConflictError(path, expected, actual);
  }
  async function mutate<T>(
    path: string,
    writeOptions: WorkspaceWriteOptions,
    action: () => Promise<T>
  ): Promise<T> {
    assertWorkspacePath(path);
    if (!capabilities.write)
      throw new WorkspaceError("workspace.read_only", "Directory was mounted read-only");
    if (
      !writeOptions ||
      !(
        writeOptions.expectedRevision === null ||
        (typeof writeOptions.expectedRevision === "string" &&
          writeOptions.expectedRevision.length > 0)
      )
    ) {
      throw new WorkspaceError(
        "workspace.expected_revision_required",
        "Every mutation requires expectedRevision"
      );
    }
    const previous = queues.get(root) ?? Promise.resolve();
    const task = previous
      .catch(() => undefined)
      .then(async () => {
        await verify(path, writeOptions.expectedRevision);
        return action();
      });
    queues.set(root, task);
    try {
      return await task;
    } catch (error) {
      throw browserFailure(error, path);
    } finally {
      if (queues.get(root) === task) queues.delete(root);
    }
  }
  const provider: WorkspaceProvider = {
    id: "gamekits.browser-directory",
    async connect() {
      const currentGeneration = generation;
      try {
        const permission = await root.queryPermission?.({ mode });
        if (
          permission &&
          permission !== "granted" &&
          (await root.requestPermission?.({ mode })) !== "granted"
        ) {
          throw new WorkspaceError(
            "workspace.permission_denied",
            "Directory permission was not granted"
          );
        }
        const connection = await refresh();
        if (currentGeneration !== generation)
          throw new WorkspaceError("workspace.disconnected", "Connection was cancelled");
        active = true;
        schedule();
        return connection;
      } catch (error) {
        throw browserFailure(error);
      }
    },
    refresh,
    async list(path = "") {
      try {
        await directory(path);
        const next = await scan();
        return [...next.entries.values()]
          .filter((entry) => {
            const parent = entry.path.includes("/")
              ? entry.path.slice(0, entry.path.lastIndexOf("/"))
              : "";
            return parent === path;
          })
          .map((entry) => ({ ...entry }));
      } catch (error) {
        throw browserFailure(error, path);
      }
    },
    read: (path) => read(path, true),
    async readText(path) {
      const file = await read(path);
      try {
        return {
          path,
          text: new TextDecoder("utf-8", { fatal: true }).decode(file.bytes),
          revision: file.revision
        };
      } catch {
        throw new WorkspaceError("workspace.invalid_text", "File is not valid UTF-8", { path });
      }
    },
    async write(path, inputBytes, writeOptions) {
      const bytes = new Uint8Array(inputBytes);
      if (bytes.byteLength > maxFileBytes)
        throw new WorkspaceError("workspace.too_large", "File exceeds the configured size limit", {
          path
        });
      return mutate(path, writeOptions, async () => {
        const handle = await fileHandle(path, writeOptions.expectedRevision === null);
        const writer = await handle.createWritable();
        try {
          if (writeOptions.expectedRevision !== null)
            await verify(path, writeOptions.expectedRevision);
          await writer.write(bytes);
          if (writeOptions.expectedRevision !== null)
            await verify(path, writeOptions.expectedRevision);
          await writer.close();
        } catch (error) {
          await writer.abort().catch(() => undefined);
          throw error;
        }
        await scanning?.catch(() => undefined);
        await scan().catch((error: unknown) =>
          emit({ type: "error", error: browserFailure(error) })
        );
        return { path, revision: await digest(bytes) };
      });
    },
    writeText(path, text, writeOptions) {
      return provider.write(path, new TextEncoder().encode(text), writeOptions);
    },
    async remove(path, writeOptions) {
      if (writeOptions?.expectedRevision === null)
        throw new WorkspaceError(
          "workspace.expected_revision_required",
          "Delete requires an existing file revision"
        );
      await mutate(path, writeOptions, async () => {
        const parts = path.split("/"),
          name = parts.pop()!;
        await (await directory(parts.join("/"))).removeEntry(name);
        await scanning?.catch(() => undefined);
        await scan().catch((error: unknown) =>
          emit({ type: "error", error: browserFailure(error) })
        );
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      schedule();
      return () => {
        listeners.delete(listener);
        if (!listeners.size && timer) {
          clearTimeout(timer);
          timer = undefined;
        }
      };
    },
    assetUrl(path, revision) {
      assertWorkspacePath(path);
      const url = objectUrls.get(path + "\0" + (revision ?? latestAssets.get(path)));
      if (!url)
        throw new WorkspaceError(
          "workspace.asset_not_prepared",
          "Read the asset before requesting its object URL",
          { path }
        );
      return url;
    },
    async disconnect() {
      active = false;
      generation++;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      await scanning?.catch(() => undefined);
      for (const url of objectUrls.values()) URL.revokeObjectURL(url);
      objectUrls.clear();
      latestAssets.clear();
      emit({ type: "disconnect" });
    }
  };
  return provider;
}
