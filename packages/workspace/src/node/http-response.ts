import type { IncomingMessage, ServerResponse } from "node:http";
import { WorkspaceError } from "../errors.js";

export function sendJson(response: ServerResponse, value: unknown, status = 200): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(value));
}

export function sendFailure(response: ServerResponse, error: unknown): void {
  const failure =
    error instanceof WorkspaceError
      ? error
      : new WorkspaceError("workspace.io", "Workspace request failed");
  const status =
    failure.code === "workspace.conflict"
      ? 409
      : failure.code === "workspace.not_found"
        ? 404
        : failure.code === "workspace.unauthorized"
          ? 401
          : failure.code === "workspace.forbidden" || failure.code === "workspace.symlink"
            ? 403
            : failure.code === "workspace.too_large"
              ? 413
              : 400;
  sendJson(
    response,
    { error: { code: failure.code, message: failure.message, details: failure.details } },
    status
  );
}

export async function readRequestBytes(
  request: IncomingMessage,
  limit: number
): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.byteLength;
    if (size > limit)
      throw new WorkspaceError("workspace.too_large", "Request exceeds the file size limit");
    chunks.push(bytes);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export function expectedHeader(request: IncomingMessage): string | null {
  const header = request.headers["x-gamekits-expected-revision"];
  if (typeof header === "string") {
    try {
      const value: unknown = JSON.parse(header);
      if (value === null || (typeof value === "string" && value.length > 0)) return value;
    } catch {
      /* Report one stable protocol error. */
    }
  }
  throw new WorkspaceError(
    "workspace.expected_revision_required",
    "Every mutation requires expectedRevision"
  );
}

export function contentType(path: string): string {
  const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
  return (
    (
      {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json",
        ".map": "application/json",
        ".glb": "model/gltf-binary",
        ".gltf": "model/gltf+json",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".svg": "image/svg+xml",
        ".webp": "image/webp",
        ".ico": "image/x-icon",
        ".woff2": "font/woff2",
        ".wasm": "application/wasm",
        ".mp3": "audio/mpeg",
        ".ogg": "audio/ogg",
        ".txt": "text/plain; charset=utf-8"
      } as Record<string, string>
    )[extension] ?? "application/octet-stream"
  );
}
