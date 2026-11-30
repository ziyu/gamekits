import { afterEach, expect, test } from "vitest";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createBrowserDirectoryProvider } from "../src/browser/directory-provider.js";
import { loadWorkspace } from "../src/load-workspace.js";
import { configureRegistry, createFixture, waitForEvent } from "./fixture.js";
import { verifyProviderConformance } from "./provider-conformance.js";

// A File System Access boundary fixture backed by real temporary files.
// Browser permission UI itself remains a host/browser integration concern.
function browserHandle(
  path: string,
  permission: PermissionState = "granted"
): FileSystemDirectoryHandle {
  const handle = {
    kind: "directory" as const,
    name: basename(path),
    queryPermission: async () => permission,
    requestPermission: async () => permission,
    async *entries() {
      for (const entry of await readdir(path, { withFileTypes: true })) {
        yield [
          entry.name,
          entry.isDirectory()
            ? browserHandle(join(path, entry.name), permission)
            : fileHandle(join(path, entry.name))
        ];
      }
    },
    async getDirectoryHandle(name: string, options: { create?: boolean } = {}) {
      try {
        if (options.create) await mkdir(join(path, name), { recursive: true });
        if (!(await stat(join(path, name))).isDirectory()) throw new Error("Not a directory");
        return browserHandle(join(path, name), permission);
      } catch {
        throw new DOMException("Missing directory", "NotFoundError");
      }
    },
    async getFileHandle(name: string, options: { create?: boolean } = {}) {
      const target = join(path, name);
      try {
        await stat(target);
      } catch {
        if (options.create) await writeFile(target, new Uint8Array());
        else throw new DOMException("Missing file", "NotFoundError");
      }
      return fileHandle(target);
    },
    async removeEntry(name: string) {
      await unlink(join(path, name));
    }
  };
  return handle as unknown as FileSystemDirectoryHandle;
}
function fileHandle(path: string): FileSystemFileHandle {
  return {
    kind: "file",
    name: basename(path),
    async getFile() {
      const data = new Uint8Array(await readFile(path));
      return new File([data], basename(path), { lastModified: (await stat(path)).mtimeMs });
    },
    async createWritable() {
      let pending = new Uint8Array();
      return {
        async write(bytes: Uint8Array) {
          pending = new Uint8Array(bytes);
        },
        async close() {
          await writeFile(path, pending);
        },
        async abort() {
          pending = new Uint8Array();
        }
      };
    }
  } as unknown as FileSystemFileHandle;
}

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function fixture(mode: "read" | "readwrite" = "readwrite") {
  const value = await createFixture();
  cleanups.push(value.cleanup);
  const provider = createBrowserDirectoryProvider(browserHandle(value.root), {
    mode,
    pollIntervalMs: 20
  });
  cleanups.push(() => provider.disconnect());
  await provider.connect();
  return { ...value, provider };
}

test("direct directory handles satisfy the shared provider contract", async () => {
  const { provider } = await fixture();
  await verifyProviderConformance(provider);
  const loaded = await loadWorkspace(provider, { configureRegistry });
  expect(loaded.registry.getValue("test.definition", "hero")).toEqual({
    value: 1,
    extension: "kept"
  });
});

test("browser directory advertises local conflict scope and honors read-only mounts", async () => {
  const { provider } = await fixture("read");
  expect((await provider.connect()).capabilities).toMatchObject({
    write: false,
    atomicReplace: false,
    conflictScope: "provider"
  });
  const file = await provider.readText("packs/main.json");
  await expect(
    provider.writeText(file.path, "edited", { expectedRevision: file.revision })
  ).rejects.toMatchObject({ code: "workspace.read_only" });
});

test("denied browser permission does not create a working connection", async () => {
  const value = await createFixture();
  cleanups.push(value.cleanup);
  const provider = createBrowserDirectoryProvider(browserHandle(value.root, "denied"));
  await expect(provider.connect()).rejects.toMatchObject({ code: "workspace.permission_denied" });
});

test("browser handle changes preserve drafts and create immutable revision URLs", async () => {
  const { provider, root } = await fixture();
  const old = await provider.read("assets/model.bin");
  const oldUrl = provider.assetUrl(old.path, old.revision);
  const changed = waitForEvent(
    provider,
    (event) => event.type === "change" && event.changes.some((entry) => entry.path === old.path)
  );
  await writeFile(join(root, old.path), new Uint8Array([6, 7]));
  await changed;
  await expect(
    provider.write(old.path, new Uint8Array([9]), { expectedRevision: old.revision })
  ).rejects.toMatchObject({ code: "workspace.conflict" });
  const current = await provider.read(old.path);
  expect(provider.assetUrl(current.path, current.revision)).not.toBe(oldUrl);
  expect([...new Uint8Array(await (await fetch(oldUrl)).arrayBuffer())]).toEqual([1, 2, 3]);
  expect([
    ...new Uint8Array(
      await (await fetch(provider.assetUrl(current.path, current.revision))).arrayBuffer()
    )
  ]).toEqual([6, 7]);
  await provider.disconnect();
  await expect(fetch(oldUrl)).rejects.toThrow();
});
