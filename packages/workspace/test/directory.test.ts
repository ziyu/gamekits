import { afterEach, describe, expect, test } from "vitest";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createNodeDirectoryProvider } from "../src/node/directory-provider.js";
import { WorkspaceConflictError } from "../src/errors.js";
import { loadWorkspace } from "../src/load-workspace.js";
import { parseWorkspaceManifest } from "../src/manifest.js";
import {
  configureRegistry,
  createFixture,
  initialPack,
  manifest,
  waitForEvent
} from "./fixture.js";
import { verifyProviderConformance } from "./provider-conformance.js";

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function fixture() {
  const value = await createFixture();
  cleanups.push(value.cleanup);
  const provider = createNodeDirectoryProvider({ root: value.root, pollIntervalMs: 20 });
  cleanups.push(() => provider.disconnect());
  await provider.connect();
  return { ...value, provider };
}

describe("directory provider", () => {
  test("satisfies the shared provider contract", async () => {
    const { provider } = await fixture();
    await verifyProviderConformance(provider);
  });
  test("loads native DataPacks with domain validation and preserves authored extensions", async () => {
    const { provider } = await fixture();
    let validated = false;
    const loaded = await loadWorkspace(provider, {
      configureRegistry,
      validateRegistry(registry) {
        validated = true;
        expect(registry.getValue("test.definition", "hero")).toEqual({
          value: 1,
          extension: "kept"
        });
      }
    });
    expect(validated).toBe(true);
    expect(loaded.files[0]?.path).toBe("packs/main.json");
    expect(loaded.registry.exportPack("test.pack")).toEqual(initialPack);
    expect(loaded.registry.revision()).toBe(1);
    expect(Object.isFrozen(loaded.registry.getValue("test.definition", "hero"))).toBe(true);
  });

  test("failed candidates leave the previous native registry intact", async () => {
    const { provider, root } = await fixture();
    const loaded = await loadWorkspace(provider, { configureRegistry });
    await writeFile(join(root, "packs/main.json"), "{broken");
    await expect(loadWorkspace(provider, { configureRegistry })).rejects.toMatchObject({
      code: "workspace.invalid_json"
    });
    expect(loaded.registry.getValue("test.definition", "hero")).toEqual({
      value: 1,
      extension: "kept"
    });
    expect(loaded.registry.revision()).toBe(1);
  });

  test("domain validators and cross-pack references execute in the native registry", async () => {
    const { provider, root } = await fixture();
    const broken = structuredClone(initialPack);
    Object.assign(broken.entries[0]!, {
      metadata: { references: [{ type: "test.definition", id: "missing", path: "dependency" }] }
    });
    await writeFile(join(root, "packs/main.json"), JSON.stringify(broken));
    await expect(loadWorkspace(provider, { configureRegistry })).rejects.toMatchObject({
      code: "data.invalid_changes"
    });
    await writeFile(
      join(root, "packs/main.json"),
      JSON.stringify({
        ...initialPack,
        entries: [{ type: "test.definition", id: "hero", data: { value: "wrong" } }]
      })
    );
    await expect(loadWorkspace(provider, { configureRegistry })).rejects.toMatchObject({
      code: "data.invalid_changes"
    });
  });

  test("same-root concurrent writers cannot both commit an old revision", async () => {
    const { provider, root } = await fixture();
    const other = createNodeDirectoryProvider({ root });
    cleanups.push(() => other.disconnect());
    const original = await provider.readText("packs/main.json");
    const outcomes = await Promise.allSettled([
      provider.writeText(original.path, "first", { expectedRevision: original.revision }),
      other.writeText(original.path, "second", { expectedRevision: original.revision })
    ]);
    expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((result) => result.status === "rejected")).toHaveLength(1);
    const rejected = outcomes.find(
      (result) => result.status === "rejected"
    ) as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(WorkspaceConflictError);
    expect(await readFile(join(root, original.path), "utf8")).toBe("first");
  });

  test("creation, binary reads, deletion and required CAS operate on actual files", async () => {
    const { provider, root } = await fixture();
    const created = await provider.write("assets/new/item.bin", new Uint8Array([9, 8, 7]), {
      expectedRevision: null
    });
    expect([...(await readFile(join(root, created.path)))]).toEqual([9, 8, 7]);
    const copy = await provider.read(created.path);
    copy.bytes.fill(0);
    expect([...(await provider.read(created.path)).bytes]).toEqual([9, 8, 7]);
    await expect(
      provider.writeText(created.path, "overwrite", { expectedRevision: null })
    ).rejects.toBeInstanceOf(WorkspaceConflictError);
    await expect(provider.writeText(created.path, "overwrite", {} as never)).rejects.toMatchObject({
      code: "workspace.expected_revision_required"
    });
    await expect(provider.remove(created.path, { expectedRevision: "old" })).rejects.toBeInstanceOf(
      WorkspaceConflictError
    );
    await provider.remove(created.path, { expectedRevision: created.revision });
    await expect(provider.read(created.path)).rejects.toMatchObject({
      code: "workspace.not_found"
    });
  });

  test("external changes notify subscribers and make stale writes conflict", async () => {
    const { provider, root } = await fixture();
    const old = await provider.readText("packs/main.json");
    const event = waitForEvent(
      provider,
      (value) => value.type === "change" && value.changes.some((change) => change.path === old.path)
    );
    await writeFile(join(root, old.path), "outside edit");
    await event;
    await expect(
      provider.writeText(old.path, "my draft", { expectedRevision: old.revision })
    ).rejects.toBeInstanceOf(WorkspaceConflictError);
    expect((await provider.readText(old.path)).text).toBe("outside edit");
  });

  test("traversal, symbolic links and private provider files are not readable", async () => {
    const { provider, root } = await fixture();
    const outside = await createFixture();
    cleanups.push(outside.cleanup);
    await symlink(outside.root, join(root, "escape"));
    await mkdir(join(root, ".git"));
    await writeFile(join(root, ".git/config"), "private");
    for (const path of [
      "../workspace.json",
      "/workspace.json",
      "assets\\model.bin",
      ".git/config"
    ]) {
      await expect(provider.read(path)).rejects.toMatchObject({ code: "workspace.invalid_path" });
    }
    await expect(provider.read("escape/workspace.json")).rejects.toMatchObject({
      code: "workspace.symlink"
    });
    await expect(
      provider.writeText("escape/workspace.json", "bad", { expectedRevision: null })
    ).rejects.toMatchObject({ code: "workspace.symlink" });
    expect(JSON.parse(await readFile(join(outside.root, "workspace.json"), "utf8"))).toEqual(
      manifest
    );
    expect((await provider.list()).map((entry) => entry.path)).not.toContain(".git");
    expect((await provider.list()).map((entry) => entry.path)).not.toContain("escape");
  });

  test("load rejects a content revision that changes while the candidate is read", async () => {
    const { provider, root } = await fixture();
    const originalRead = provider.readText.bind(provider);
    let changed = false;
    provider.readText = async (path) => {
      const file = await originalRead(path);
      if (path === "packs/main.json" && !changed) {
        changed = true;
        await writeFile(join(root, path), JSON.stringify({ ...initialPack, version: "2.0.0" }));
      }
      return file;
    };
    await expect(loadWorkspace(provider, { configureRegistry })).rejects.toMatchObject({
      code: "workspace.changed_during_read"
    });
  });

  test("manifest roots are explicit, portable and disjoint", () => {
    expect(parseWorkspaceManifest(JSON.stringify(manifest))).toEqual(manifest);
    for (const roots of [[".."], ["packs", "packs/sub"], ["/packs"], ["packs", "assets"]]) {
      expect(() => parseWorkspaceManifest({ ...manifest, packRoots: roots })).toThrow();
    }
  });
});
