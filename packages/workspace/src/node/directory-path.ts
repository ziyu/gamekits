import { lstat, mkdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { WorkspaceError } from "../errors.js";
import { assertWorkspacePath } from "../path.js";

export async function canonicalDirectory(root: string): Promise<string> {
  const canonical = await realpath(resolve(root));
  if (!(await lstat(canonical)).isDirectory()) {
    throw new WorkspaceError("workspace.invalid_root", "Workspace root must be a directory");
  }
  return canonical;
}

/** Check each component; neither reads nor writes follow a symlink out of a mount. */
export async function directoryPath(
  root: string,
  path: string,
  options: { createParents?: boolean; allowRoot?: boolean } = {}
): Promise<string> {
  assertWorkspacePath(path, options.allowRoot);
  if (!path) return root;
  let current = root;
  const parts = path.split("/");
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]!);
    let stat;
    try {
      stat = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (index < parts.length - 1 && options.createParents) {
        await mkdir(current).catch((failure: NodeJS.ErrnoException) => {
          if (failure.code !== "EEXIST") throw failure;
        });
        stat = await lstat(current);
      } else if (index === parts.length - 1) {
        return current;
      } else {
        throw error;
      }
    }
    if (stat.isSymbolicLink()) {
      throw new WorkspaceError("workspace.symlink", "Symbolic links are not workspace files", {
        path
      });
    }
    if (index < parts.length - 1 && !stat.isDirectory()) {
      throw new WorkspaceError("workspace.invalid_path", "Parent is not a directory", { path });
    }
  }
  return current;
}
