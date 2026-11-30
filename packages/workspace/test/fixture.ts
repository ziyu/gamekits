import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DataRegistry } from "@gamekits/data";
import type { WorkspaceEvent, WorkspaceProvider } from "../src/contract.js";

export const manifest = {
  schemaVersion: 1,
  id: "test.content",
  name: "Shared content",
  packRoots: ["packs"],
  assetRoots: ["assets"]
};
export const initialPack = {
  id: "test.pack",
  version: "1.0.0",
  entries: [{ type: "test.definition", id: "hero", data: { value: 1, extension: "kept" } }]
};
export async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), "gamekits-workspace-"));
  await mkdir(join(root, "packs"));
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "workspace.json"), JSON.stringify(manifest));
  await writeFile(join(root, "packs/main.json"), JSON.stringify(initialPack));
  await writeFile(join(root, "assets/model.bin"), new Uint8Array([1, 2, 3]));
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}
export function configureRegistry(registry: DataRegistry) {
  registry.registerType<{ value: number }>({
    type: "test.definition",
    validate: (document) =>
      typeof document.data.value === "number"
        ? []
        : [{ code: "test.value", message: "Expected a numeric value", severity: "error" }],
    references: (document) => (document.metadata?.references as []) ?? []
  });
}
export function waitForEvent(
  provider: WorkspaceProvider,
  match: (event: WorkspaceEvent) => boolean
): Promise<WorkspaceEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error("Workspace event timed out"));
    }, 3500);
    const off = provider.subscribe((event) => {
      if (match(event)) {
        clearTimeout(timer);
        off();
        resolve(event);
      }
    });
  });
}
