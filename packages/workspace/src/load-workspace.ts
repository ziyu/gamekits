import { createDataRegistry, type DataPack, type DataRegistry } from "@gamekits/data";
import type { WorkspaceManifest, WorkspaceProvider } from "./contract.js";
import { WorkspaceError } from "./errors.js";
import { parseWorkspaceManifest } from "./manifest.js";

export type LoadWorkspaceOptions = {
  configureRegistry(registry: DataRegistry): void;
  validateRegistry?(registry: DataRegistry): void | Promise<void>;
};
export type LoadedWorkspace = {
  manifest: WorkspaceManifest;
  registry: DataRegistry;
  files: Array<{ path: string; revision: string; packId: string }>;
  revision: string;
};

/** Build an isolated candidate. Failure never mutates a previously returned registry. */
export async function loadWorkspace(
  provider: WorkspaceProvider,
  options: LoadWorkspaceOptions
): Promise<LoadedWorkspace> {
  await provider.connect();
  const before = await provider.refresh();
  const manifestFile = await provider.readText("workspace.json");
  const manifest = parseWorkspaceManifest(manifestFile.text);
  const paths: string[] = [];
  async function visit(root: string): Promise<void> {
    for (const entry of await provider.list(root)) {
      if (entry.kind === "directory") await visit(entry.path);
      else if (entry.path.endsWith(".json")) paths.push(entry.path);
    }
  }
  for (const root of manifest.packRoots) await visit(root);
  paths.sort();
  const packs: DataPack[] = [];
  const files: LoadedWorkspace["files"] = [];
  for (const path of paths) {
    const file = await provider.readText(path);
    let pack: DataPack;
    try {
      pack = JSON.parse(file.text) as DataPack;
    } catch {
      throw new WorkspaceError("workspace.invalid_json", "DataPack is not valid JSON: " + path, {
        path
      });
    }
    packs.push(pack);
    files.push({ path, revision: file.revision, packId: pack?.id });
  }
  const registry = createDataRegistry();
  options.configureRegistry(registry);
  registry.registerPacks(packs);
  await options.validateRegistry?.(registry);
  const after = await provider.refresh();
  if (before.revision !== after.revision) {
    throw new WorkspaceError(
      "workspace.changed_during_read",
      "Workspace changed while loading; retry",
      {
        expectedRevision: before.revision,
        actualRevision: after.revision
      }
    );
  }
  return { manifest, registry, files, revision: after.revision };
}
