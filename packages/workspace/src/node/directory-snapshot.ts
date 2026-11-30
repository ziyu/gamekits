import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { WorkspaceChange, WorkspaceEntry } from "../contract.js";
import { isWorkspaceInternalName } from "../path.js";

export function contentRevision(bytes: Uint8Array | string): string {
  return "sha256:" + createHash("sha256").update(bytes).digest("hex");
}

export type DirectorySnapshot = { revision: string; entries: Map<string, WorkspaceEntry> };
type CachedFile = { fingerprint: string; revision: string; size: number };

export function createDirectoryScanner(root: string) {
  const cache = new Map<string, CachedFile>();
  return async (): Promise<DirectorySnapshot> => {
    const entries = new Map<string, WorkspaceEntry>();
    async function visit(relative: string): Promise<void> {
      const directory = relative ? join(root, relative) : root;
      const children = (await readdir(directory, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      for (const entry of children) {
        if (isWorkspaceInternalName(entry.name) || entry.isSymbolicLink()) continue;
        const path = relative ? relative + "/" + entry.name : entry.name;
        if (entry.isDirectory()) {
          entries.set(path, { path, kind: "directory" });
          await visit(path);
        } else if (entry.isFile()) {
          const absolute = join(root, path);
          const stat = await lstat(absolute, { bigint: true });
          if (stat.isSymbolicLink()) continue;
          const fingerprint = [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
          let file = cache.get(path);
          if (file?.fingerprint !== fingerprint) {
            file = {
              fingerprint,
              revision: contentRevision(await readFile(absolute)),
              size: Number(stat.size)
            };
            cache.set(path, file);
          }
          entries.set(path, { path, kind: "file", revision: file.revision, size: file.size });
        }
      }
    }
    await visit("");
    for (const path of cache.keys()) if (!entries.has(path)) cache.delete(path);
    return {
      revision: contentRevision(JSON.stringify([...entries.values()])),
      entries
    };
  };
}

export function directoryChanges(
  previous: DirectorySnapshot,
  next: DirectorySnapshot
): WorkspaceChange[] {
  const changes: WorkspaceChange[] = [];
  for (const [path, entry] of next.entries) {
    const old = previous.entries.get(path);
    if (!old || old.kind !== entry.kind || old.revision !== entry.revision) {
      changes.push({
        path,
        kind: old ? "updated" : "created",
        revision: entry.revision ?? null
      });
    }
  }
  for (const path of previous.entries.keys()) {
    if (!next.entries.has(path)) changes.push({ path, kind: "deleted", revision: null });
  }
  return changes;
}
