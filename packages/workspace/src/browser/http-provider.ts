import type {
  WorkspaceConnection,
  WorkspaceEvent,
  WorkspaceListener,
  WorkspaceProvider,
  WorkspaceWriteOptions
} from "../contract.js";
import { WorkspaceConflictError, WorkspaceError } from "../errors.js";
import { assertWorkspacePath } from "../path.js";

export type HttpWorkspaceProviderOptions = {
  baseUrl: string;
  token?: string;
  pollIntervalMs?: number;
  fetch?: typeof globalThis.fetch;
};

type WireError = { code?: string; message?: string; details?: Record<string, unknown> };

/** A continuous directory connection, with server-side compare-and-swap writes. */
export function createHttpWorkspaceProvider(
  options: HttpWorkspaceProviderOptions
): WorkspaceProvider {
  const base = new URL(options.baseUrl);
  if (!["http:", "https:"].includes(base.protocol)) {
    throw new WorkspaceError("workspace.invalid_options", "Expected an HTTP workspace URL");
  }
  const token =
    options.token ??
    new URLSearchParams(base.hash.slice(1)).get("token") ??
    base.searchParams.get("token") ??
    "";
  base.hash = "";
  base.search = "";
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  const fetcher = options.fetch ?? globalThis.fetch;
  const pollIntervalMs = options.pollIntervalMs ?? 750;
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 10) {
    throw new WorkspaceError("workspace.invalid_options", "Invalid polling interval");
  }
  let active = false,
    disconnected = false,
    generation = 0;
  let cursor: string | undefined;
  let connection: WorkspaceConnection | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pollController: AbortController | undefined;
  const listeners = new Set<WorkspaceListener>();

  function emit(event: WorkspaceEvent): void {
    // Subscription changes made by a listener take effect on the next event.
    const currentListeners = Array.from(listeners);
    for (const listener of currentListeners) {
      try {
        listener(event);
      } catch {
        /* View failures do not interrupt synchronization. */
      }
    }
  }
  function endpoint(name: string, path?: string): URL {
    const url = new URL("api/" + name, base);
    if (path !== undefined)
      url.searchParams.set("path", assertWorkspacePath(path, name === "files"));
    return url;
  }
  async function request(url: URL, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try {
      const headers = new Headers(init.headers);
      if (token) headers.set("Authorization", "Bearer " + token);
      response = await fetcher(url, { ...init, headers, cache: "no-store", credentials: "omit" });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new WorkspaceError("workspace.disconnected", "Unable to reach the workspace service");
    }
    if (!response.ok) {
      let error: WireError = {};
      try {
        error = ((await response.json()) as { error?: WireError }).error ?? {};
      } catch {
        /* Non-JSON transport errors. */
      }
      if (error.code === "workspace.conflict") {
        throw new WorkspaceConflictError(
          String(error.details?.path ?? ""),
          error.details?.expectedRevision as string | null,
          error.details?.actualRevision as string | null
        );
      }
      throw new WorkspaceError(
        error.code ?? "workspace.http",
        error.message ?? "Workspace request failed",
        {
          ...error.details,
          status: response.status
        }
      );
    }
    return response;
  }
  function schedule(): void {
    if (timer || !active || !listeners.size) return;
    const currentGeneration = generation;
    timer = setTimeout(() => {
      timer = undefined;
      pollController = new AbortController();
      const url = endpoint("changes");
      if (cursor) url.searchParams.set("since", cursor);
      void request(url, { signal: pollController.signal })
        .then(async (response) => {
          const event = (await response.json()) as Extract<WorkspaceEvent, { type: "change" }>;
          if (!active || currentGeneration !== generation) return;
          const changed = event.revision !== cursor;
          cursor = event.revision;
          if (connection) connection.revision = event.revision;
          if (changed || event.reset || disconnected) {
            emit({ ...event, reset: event.reset || disconnected });
          }
          disconnected = false;
        })
        .catch((error: unknown) => {
          if (!active || currentGeneration !== generation) return;
          if (!disconnected) emit({ type: "disconnect", error });
          else emit({ type: "error", error });
          disconnected = true;
        })
        .finally(() => {
          if (currentGeneration === generation) {
            pollController = undefined;
            schedule();
          }
        });
    }, pollIntervalMs);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
  }
  async function refresh(): Promise<WorkspaceConnection> {
    const result = (await (await request(endpoint("workspace"))).json()) as WorkspaceConnection;
    connection = structuredClone(result);
    return structuredClone(result);
  }
  const provider: WorkspaceProvider = {
    id: "gamekits.http-workspace",
    async connect() {
      if (active && connection && !disconnected) return structuredClone(connection);
      const currentGeneration = generation;
      const result = await refresh();
      if (currentGeneration !== generation) {
        throw new WorkspaceError("workspace.disconnected", "Connection was cancelled");
      }
      cursor = result.revision;
      active = true;
      disconnected = false;
      schedule();
      return result;
    },
    refresh,
    async list(path = "") {
      return (await request(endpoint("files", path))).json();
    },
    async read(path) {
      const response = await request(endpoint("file", path));
      const revision = response.headers.get("X-GameKits-Revision");
      if (!revision)
        throw new WorkspaceError("workspace.protocol", "Missing file revision", { path });
      return { path, bytes: new Uint8Array(await response.arrayBuffer()), revision };
    },
    async readText(path) {
      const file = await provider.read(path);
      try {
        return {
          path,
          text: new TextDecoder("utf-8", { fatal: true }).decode(file.bytes),
          revision: file.revision
        };
      } catch {
        throw new WorkspaceError("workspace.invalid_text", "File is not valid UTF-8", { path });
      }
    },
    async write(path, bytes, writeOptions) {
      validateExpectedRevision(writeOptions);
      const response = await request(endpoint("file", path), {
        method: "PUT",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-GameKits-Expected-Revision": JSON.stringify(writeOptions.expectedRevision)
        },
        body: new Uint8Array(bytes)
      });
      return response.json();
    },
    writeText(path, text, writeOptions) {
      return provider.write(path, new TextEncoder().encode(text), writeOptions);
    },
    async remove(path, writeOptions) {
      validateExpectedRevision(writeOptions);
      await request(endpoint("file", path), {
        method: "DELETE",
        headers: { "X-GameKits-Expected-Revision": JSON.stringify(writeOptions.expectedRevision) }
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      schedule();
      return () => {
        listeners.delete(listener);
        if (!listeners.size && timer) {
          clearTimeout(timer);
          timer = undefined;
        }
      };
    },
    assetUrl(path, revision) {
      const url = endpoint("asset", path);
      if (token) url.searchParams.set("token", token);
      if (revision) url.searchParams.set("revision", revision);
      return url.href;
    },
    async disconnect() {
      active = false;
      generation++;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      pollController?.abort();
      pollController = undefined;
      connection = undefined;
      cursor = undefined;
      emit({ type: "disconnect" });
    }
  };
  return provider;
}

function validateExpectedRevision(options: WorkspaceWriteOptions): void {
  if (
    !options ||
    !(
      options.expectedRevision === null ||
      (typeof options.expectedRevision === "string" && options.expectedRevision.length > 0)
    )
  ) {
    throw new WorkspaceError(
      "workspace.expected_revision_required",
      "Every write requires expectedRevision"
    );
  }
}
