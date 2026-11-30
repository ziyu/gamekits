import { randomUUID } from "node:crypto";
import { link, lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  WorkspaceCapabilities,
  WorkspaceConnection,
  WorkspaceEvent,
  WorkspaceListener,
  WorkspaceProvider,
  WorkspaceWriteOptions
} from "../contract.js";
import { WorkspaceConflictError, WorkspaceError, workspaceFailure } from "../errors.js";
import { parseWorkspaceManifest } from "../manifest.js";
import { assertWorkspacePath } from "../path.js";
import { canonicalDirectory, directoryPath } from "./directory-path.js";
import {
  contentRevision,
  createDirectoryScanner,
  directoryChanges,
  type DirectorySnapshot
} from "./directory-snapshot.js";

export type NodeDirectoryProviderOptions = {
  root: string;
  pollIntervalMs?: number;
  maxFileBytes?: number;
};

const queues = new Map<string, Promise<unknown>>();
const capabilities: WorkspaceCapabilities = {
  read: true,
  write: true,
  remove: true,
  watch: true,
  atomicReplace: true,
  conflictScope: "authority"
};

async function serializeDirectory<T>(root: string, action: () => Promise<T>): Promise<T> {
  const previous = queues.get(root) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(action);
  queues.set(root, current);
  try {
    return await current;
  } finally {
    if (queues.get(root) === current) queues.delete(root);
  }
}

function expectedRevision(options: WorkspaceWriteOptions): string | null {
  if (
    !options ||
    !(
      options.expectedRevision === null ||
      (typeof options.expectedRevision === "string" && options.expectedRevision.length > 0)
    )
  ) {
    throw new WorkspaceError(
      "workspace.expected_revision_required",
      "Every write requires expectedRevision"
    );
  }
  return options.expectedRevision;
}

/** Multiple clients share one CAS authority; outside writes are discovered by content revision. */
export function createNodeDirectoryProvider(
  options: NodeDirectoryProviderOptions
): WorkspaceProvider {
  const pollIntervalMs = options.pollIntervalMs ?? 750;
  const maxFileBytes = options.maxFileBytes ?? 64 * 1024 * 1024;
  if (
    !Number.isFinite(pollIntervalMs) ||
    pollIntervalMs < 10 ||
    !Number.isSafeInteger(maxFileBytes) ||
    maxFileBytes < 1
  ) {
    throw new WorkspaceError("workspace.invalid_options", "Invalid directory provider limits");
  }
  let root: string | undefined;
  let initializing: Promise<void> | undefined;
  let scanner: ReturnType<typeof createDirectoryScanner>;
  let snapshot: DirectorySnapshot | undefined;
  let scanning: Promise<DirectorySnapshot> | undefined;
  let connected = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<WorkspaceListener>();

  function emit(event: WorkspaceEvent): void {
    // Subscription changes made by a listener take effect on the next event.
    const currentListeners = Array.from(listeners);
    for (const listener of currentListeners) {
      try {
        listener(event);
      } catch {
        /* A view cannot break file commits. */
      }
    }
  }
  async function initialize(): Promise<string> {
    initializing ??= canonicalDirectory(options.root)
      .then((value) => {
        root = value;
        scanner = createDirectoryScanner(value);
      })
      .catch((error: unknown) => {
        initializing = undefined;
        throw workspaceFailure(error);
      });
    await initializing;
    return root!;
  }
  async function scan(): Promise<DirectorySnapshot> {
    await initialize();
    if (scanning) return scanning;
    scanning = scanner()
      .then((next) => {
        const previous = snapshot;
        snapshot = next;
        if (previous && next.revision !== previous.revision) {
          emit({
            type: "change",
            revision: next.revision,
            changes: directoryChanges(previous, next)
          });
        }
        return next;
      })
      .finally(() => {
        scanning = undefined;
      });
    return scanning;
  }
  function schedule(): void {
    if (timer || !connected || !listeners.size) return;
    timer = setTimeout(() => {
      timer = undefined;
      void scan()
        .catch((error: unknown) => emit({ type: "error", error: workspaceFailure(error) }))
        .finally(schedule);
    }, pollIntervalMs);
    timer.unref();
  }
  async function readBytes(path: string) {
    assertWorkspacePath(path);
    try {
      const absolute = await directoryPath(await initialize(), path);
      const stat = await lstat(absolute);
      if (!stat.isFile())
        throw new WorkspaceError("workspace.not_file", "Expected a regular file", { path });
      if (stat.size > maxFileBytes)
        throw new WorkspaceError("workspace.too_large", "File exceeds the configured size limit", {
          path
        });
      const bytes = new Uint8Array(await readFile(absolute));
      return { path, bytes, revision: contentRevision(bytes) };
    } catch (error) {
      throw workspaceFailure(error, path);
    }
  }
  async function currentRevision(path: string): Promise<string | null> {
    try {
      return (await readBytes(path)).revision;
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === "workspace.not_found") return null;
      throw error;
    }
  }
  async function verify(path: string, expected: string | null): Promise<void> {
    const actual = await currentRevision(path);
    if (actual !== expected) throw new WorkspaceConflictError(path, expected, actual);
  }
  async function refresh(): Promise<WorkspaceConnection> {
    const next = await scan();
    const manifest = parseWorkspaceManifest((await provider.readText("workspace.json")).text);
    return { manifest, revision: next.revision, capabilities: { ...capabilities } };
  }
  const provider: WorkspaceProvider = {
    id: "gamekits.node-directory",
    async connect() {
      const currentGeneration = generation;
      const connection = await refresh();
      if (currentGeneration !== generation)
        throw new WorkspaceError("workspace.disconnected", "Connection was cancelled");
      connected = true;
      schedule();
      return connection;
    },
    refresh,
    async list(path = "") {
      try {
        await directoryPath(await initialize(), path, { allowRoot: true });
        const next = await scan();
        if (path && next.entries.get(path)?.kind !== "directory") {
          throw new WorkspaceError("workspace.not_found", "Directory not found", { path });
        }
        return [...next.entries.values()]
          .filter((entry) => {
            const parent = entry.path.includes("/")
              ? entry.path.slice(0, entry.path.lastIndexOf("/"))
              : "";
            return parent === path;
          })
          .map((entry) => ({ ...entry }));
      } catch (error) {
        throw workspaceFailure(error, path);
      }
    },
    read: readBytes,
    async readText(path) {
      const file = await readBytes(path);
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
    async write(path, input, writeOptions) {
      assertWorkspacePath(path);
      const expected = expectedRevision(writeOptions);
      const bytes = new Uint8Array(input);
      if (bytes.byteLength > maxFileBytes) {
        throw new WorkspaceError("workspace.too_large", "File exceeds the configured size limit", {
          path
        });
      }
      const directory = await initialize();
      return serializeDirectory(directory, async () => {
        await verify(path, expected);
        const target = await directoryPath(directory, path, { createParents: true });
        const temporary = join(dirname(target), ".gamekits-workspace-" + randomUUID() + ".tmp");
        let handle;
        try {
          let mode = 0o644;
          try {
            mode = (await lstat(target)).mode & 0o777;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
          handle = await open(temporary, "wx", mode);
          await handle.writeFile(bytes);
          await handle.sync();
          await handle.close();
          handle = undefined;
          await directoryPath(directory, path);
          await verify(path, expected);
          if (expected === null) {
            try {
              await link(temporary, target);
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === "EEXIST") {
                throw new WorkspaceConflictError(path, null, await currentRevision(path));
              }
              throw error;
            }
            await unlink(temporary);
          } else {
            await rename(temporary, target);
          }
        } catch (error) {
          throw workspaceFailure(error, path);
        } finally {
          await handle?.close().catch(() => undefined);
          await unlink(temporary).catch(() => undefined);
        }
        // Finish an earlier scan, then scan the committed revision.
        await scanning?.catch(() => undefined);
        await scan().catch((error: unknown) =>
          emit({ type: "error", error: workspaceFailure(error) })
        );
        return { path, revision: contentRevision(bytes) };
      });
    },
    writeText(path, text, writeOptions) {
      return provider.write(path, new TextEncoder().encode(text), writeOptions);
    },
    async remove(path, writeOptions) {
      assertWorkspacePath(path);
      const expected = expectedRevision(writeOptions);
      if (expected === null) {
        throw new WorkspaceError(
          "workspace.expected_revision_required",
          "Delete requires an existing file revision",
          { path }
        );
      }
      const directory = await initialize();
      await serializeDirectory(directory, async () => {
        await verify(path, expected);
        try {
          await unlink(await directoryPath(directory, path));
        } catch (error) {
          throw workspaceFailure(error, path);
        }
        await scanning?.catch(() => undefined);
        await scan().catch((error: unknown) =>
          emit({ type: "error", error: workspaceFailure(error) })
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
      if (!root)
        throw new WorkspaceError("workspace.disconnected", "Connect before resolving asset URLs");
      const url = pathToFileURL(join(root, path));
      if (revision) url.searchParams.set("revision", revision);
      return url.href;
    },
    async disconnect() {
      connected = false;
      generation++;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      await scanning?.catch(() => undefined);
      emit({ type: "disconnect" });
    }
  };
  return provider;
}
