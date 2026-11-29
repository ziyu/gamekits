import { WorkspaceError } from "./errors.js";

/** Portable, relative, slash-separated file names. No URI or host path interpretation. */
export function assertWorkspacePath(path: string, allowRoot = false): string {
  if (allowRoot && path === "") return path;
  if (
    typeof path !== "string" ||
    !path ||
    path.includes("\\") ||
    path.includes(":") ||
    Array.from(path).some((character) => character.charCodeAt(0) < 32) ||
    path
      .split("/")
      .some(
        (part) =>
          !part ||
          part === "." ||
          part === ".." ||
          part === ".git" ||
          part.startsWith(".gamekits-workspace-")
      )
  ) {
    throw new WorkspaceError("workspace.invalid_path", "Expected a relative workspace path", {
      path
    });
  }
  return path;
}

export function isWorkspaceInternalName(name: string): boolean {
  return name === ".git" || name === "node_modules" || name.startsWith(".gamekits-workspace-");
}
