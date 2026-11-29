import { lstat, readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { WorkspaceError, workspaceFailure } from "../errors.js";
import { canonicalDirectory, directoryPath } from "./directory-path.js";
import { contentType } from "./http-response.js";

export async function prepareStaticMounts(
  input: Record<string, string> = {}
): Promise<Map<string, string>> {
  const mounts = new Map<string, string>();
  for (const [prefix, root] of Object.entries(input)) {
    if (!/^\/[a-zA-Z0-9_-]+$/u.test(prefix) || prefix === "/api") {
      throw new WorkspaceError(
        "workspace.invalid_mount",
        "Static mount must be one URL path segment",
        { prefix }
      );
    }
    mounts.set(prefix, await canonicalDirectory(root));
  }
  return mounts;
}

export async function serveStaticMount(
  pathname: string,
  mounts: Map<string, string>,
  response: ServerResponse
): Promise<boolean> {
  for (const [prefix, root] of mounts) {
    if (pathname !== prefix && !pathname.startsWith(prefix + "/")) continue;
    try {
      let relative = decodeURIComponent(pathname.slice(prefix.length)).replace(/^\/|\/$/gu, "");
      let path = await directoryPath(root, relative, { allowRoot: true });
      if ((await lstat(path)).isDirectory()) {
        relative = relative ? relative + "/index.html" : "index.html";
        path = await directoryPath(root, relative);
      }
      if (!(await lstat(path)).isFile())
        throw new WorkspaceError("workspace.not_found", "Static file not found");
      const bytes = await readFile(path);
      response.writeHead(200, { "Content-Type": contentType(path), "Cache-Control": "no-cache" });
      response.end(bytes);
      return true;
    } catch (error) {
      throw workspaceFailure(error);
    }
  }
  return false;
}
