import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { WorkspaceEvent, WorkspaceProvider } from "../contract.js";
import { WorkspaceConflictError, WorkspaceError } from "../errors.js";
import {
  createNodeDirectoryProvider,
  type NodeDirectoryProviderOptions
} from "./directory-provider.js";
import {
  contentType,
  expectedHeader,
  readRequestBytes,
  sendFailure,
  sendJson
} from "./http-response.js";
import { prepareStaticMounts, serveStaticMount } from "./static-files.js";

export type NodeWorkspaceServerOptions = NodeDirectoryProviderOptions & {
  port?: number;
  token?: string;
  allowedOrigins?: string[];
  staticMounts?: Record<string, string>;
};
export type NodeWorkspaceServer = {
  url: string;
  token: string;
  connectionUrl: string;
  provider: WorkspaceProvider;
  close(): Promise<void>;
};
type ChangeEvent = Extract<WorkspaceEvent, { type: "change" }>;

/** A loopback-only authority for one explicitly selected directory. */
export async function createNodeWorkspaceServer(
  options: NodeWorkspaceServerOptions
): Promise<NodeWorkspaceServer> {
  const port = options.port ?? 4317;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new WorkspaceError("workspace.invalid_options", "Invalid service port");
  }
  const token = options.token ?? randomBytes(32).toString("base64url");
  if (token.length < 16)
    throw new WorkspaceError(
      "workspace.invalid_options",
      "Service token must have at least 16 characters"
    );
  const origins = new Set(
    (options.allowedOrigins ?? []).map((origin) => {
      const parsed = new URL(origin);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        throw new WorkspaceError("workspace.invalid_options", "Expected an HTTP origin");
      }
      return parsed.origin;
    })
  );
  const mounts = await prepareStaticMounts(options.staticMounts);
  const provider = createNodeDirectoryProvider(options);
  const initial = await provider.connect();
  let revision = initial.revision;
  const history: Array<{ from: string; event: ChangeEvent }> = [];
  const off = provider.subscribe((event) => {
    if (event.type !== "change") return;
    history.push({ from: revision, event });
    revision = event.revision;
    if (history.length > 128) history.shift();
  });
  const publicRoot = join(
    dirname(createRequire(import.meta.url).resolve("@gamekits/workspace/package.json")),
    "public"
  );
  let url = "",
    connectionUrl = "",
    actualPort = port;

  function authorize(request: IncomingMessage, target: URL): void {
    const authorization = request.headers.authorization;
    const supplied = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : target.pathname === "/api/asset"
        ? (target.searchParams.get("token") ?? "")
        : "";
    const a = Buffer.from(supplied),
      b = Buffer.from(token);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new WorkspaceError(
        "workspace.unauthorized",
        "A workspace connection token is required"
      );
    }
  }
  function checkOrigin(request: IncomingMessage, response: ServerResponse): void {
    const host = request.headers.host;
    if (host !== "127.0.0.1:" + actualPort && host !== "localhost:" + actualPort) {
      throw new WorkspaceError(
        "workspace.forbidden",
        "Workspace service only accepts loopback hosts"
      );
    }
    const origin = request.headers.origin;
    if (
      origin &&
      !origins.has(origin) &&
      origin !== url.slice(0, -1) &&
      origin !== "http://localhost:" + actualPort
    ) {
      throw new WorkspaceError("workspace.forbidden", "This editor origin is not allowed");
    }
    if (origin) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Vary", "Origin");
      response.setHeader("Access-Control-Expose-Headers", "X-GameKits-Revision");
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
  }
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    checkOrigin(request, response);
    const target = new URL(request.url ?? "/", url);
    const method = request.method ?? "GET";
    if (method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type, X-GameKits-Expected-Revision",
        "Access-Control-Allow-Private-Network": "true",
        "Access-Control-Max-Age": "600"
      });
      response.end();
      return;
    }
    if (method === "GET" && target.pathname === "/api/launch") {
      // The token is disclosed only to this service's own launcher, never to CORS clients.
      const origin = request.headers.origin;
      if (origin && origin !== url.slice(0, -1) && origin !== "http://localhost:" + actualPort) {
        throw new WorkspaceError("workspace.forbidden", "Open the local launcher to connect");
      }
      sendJson(response, {
        manifest: initial.manifest,
        connectionUrl,
        links: [...mounts.keys()].map((prefix) => ({
          name: prefix.slice(1),
          href: prefix + "/?workspace=" + encodeURIComponent(connectionUrl)
        }))
      });
      return;
    }
    if (method === "GET" && ["/", "/launch.js", "/launch.css"].includes(target.pathname)) {
      const file = target.pathname === "/" ? "launch.html" : target.pathname.slice(1);
      response.writeHead(200, { "Content-Type": contentType(file), "Cache-Control": "no-store" });
      response.end(await readFile(join(publicRoot, file)));
      return;
    }
    if (target.pathname.startsWith("/api/")) {
      authorize(request, target);
      const path = target.searchParams.get("path") ?? "";
      if (method === "GET" && target.pathname === "/api/workspace") {
        sendJson(response, await provider.refresh());
        return;
      }
      if (method === "GET" && target.pathname === "/api/files") {
        sendJson(response, await provider.list(path));
        return;
      }
      if (method === "GET" && target.pathname === "/api/changes") {
        await provider.refresh();
        const since = target.searchParams.get("since");
        const start = history.findIndex((entry) => entry.from === since);
        const changes = new Map<string, ChangeEvent["changes"][number]>();
        if (start >= 0) {
          for (const entry of history.slice(start))
            for (const change of entry.event.changes) changes.set(change.path, change);
        }
        sendJson(response, {
          type: "change",
          revision,
          changes: [...changes.values()],
          reset: since !== revision && start < 0
        });
        return;
      }
      if (method === "GET" && ["/api/file", "/api/asset"].includes(target.pathname)) {
        const file = await provider.read(path);
        const expected = target.searchParams.get("revision");
        if (expected && file.revision !== expected)
          throw new WorkspaceConflictError(path, expected, file.revision);
        response.writeHead(200, {
          "Content-Type": contentType(path),
          "X-GameKits-Revision": file.revision,
          "Cache-Control":
            target.pathname === "/api/asset" && expected
              ? "private, max-age=31536000, immutable"
              : "no-store"
        });
        response.end(file.bytes);
        return;
      }
      if (method === "PUT" && target.pathname === "/api/file") {
        const expectedRevision = expectedHeader(request);
        const bytes = await readRequestBytes(request, options.maxFileBytes ?? 64 * 1024 * 1024);
        sendJson(response, await provider.write(path, bytes, { expectedRevision }));
        return;
      }
      if (method === "DELETE" && target.pathname === "/api/file") {
        await provider.remove(path, { expectedRevision: expectedHeader(request) });
        response.writeHead(204);
        response.end();
        return;
      }
    } else if (method === "GET") {
      if (mounts.has(target.pathname)) {
        response.writeHead(302, { Location: target.pathname + "/" + target.search });
        response.end();
        return;
      }
      if (await serveStaticMount(target.pathname, mounts, response)) return;
    }
    throw new WorkspaceError("workspace.not_found", "Workspace endpoint not found");
  }
  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (!response.headersSent) sendFailure(response, error);
      else response.destroy();
    });
  });
  server.requestTimeout = 30000;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a loopback address");
    actualPort = address.port;
    url = "http://127.0.0.1:" + actualPort + "/";
    connectionUrl = url + "#token=" + encodeURIComponent(token);
  } catch (error) {
    off();
    await provider.disconnect();
    throw error;
  }
  let closing: Promise<void> | undefined;
  return {
    url,
    token,
    connectionUrl,
    provider,
    close() {
      closing ??= (async () => {
        off();
        await provider.disconnect();
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
          server.closeIdleConnections();
        });
      })();
      return closing;
    }
  };
}
