import type { WorkspaceManifest } from "./contract.js";
import { WorkspaceError } from "./errors.js";
import { assertWorkspacePath } from "./path.js";

export function parseWorkspaceManifest(input: unknown): WorkspaceManifest {
  let value: unknown = input;
  try {
    if (typeof input === "string") value = JSON.parse(input);
  } catch {
    throw new WorkspaceError("workspace.invalid_manifest", "Workspace manifest is not valid JSON");
  }
  const manifest = value as Partial<WorkspaceManifest> | null;
  if (
    !manifest ||
    manifest.schemaVersion !== 1 ||
    typeof manifest.id !== "string" ||
    !manifest.id.trim() ||
    typeof manifest.name !== "string" ||
    !manifest.name.trim() ||
    !Array.isArray(manifest.packRoots) ||
    !manifest.packRoots.length ||
    !Array.isArray(manifest.assetRoots)
  ) {
    throw new WorkspaceError(
      "workspace.invalid_manifest",
      "Expected workspace manifest schemaVersion 1"
    );
  }
  const roots = [...manifest.packRoots, ...manifest.assetRoots];
  for (const root of roots) assertWorkspacePath(root);
  for (let i = 0; i < roots.length; i++) {
    for (let j = i + 1; j < roots.length; j++) {
      const a = roots[i]!,
        b = roots[j]!;
      if (a === b || a.startsWith(b + "/") || b.startsWith(a + "/")) {
        throw new WorkspaceError("workspace.invalid_manifest", "Workspace roots must not overlap", {
          roots
        });
      }
    }
  }
  return structuredClone(manifest as WorkspaceManifest);
}
