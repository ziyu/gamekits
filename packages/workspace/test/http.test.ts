import { afterEach, expect, test } from "vitest";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { request as httpRequest } from "node:http";
import { createHttpWorkspaceProvider } from "../src/browser/http-provider.js";
import { createNodeWorkspaceServer } from "../src/node/server.js";
import { WorkspaceConflictError } from "../src/errors.js";
import { loadWorkspace } from "../src/load-workspace.js";
import { configureRegistry, createFixture, waitForEvent } from "./fixture.js";
import { verifyProviderConformance } from "./provider-conformance.js";

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function fixture(options: { staticMounts?: Record<string, string> } = {}) {
  const value = await createFixture();
  cleanups.push(value.cleanup);
  const service = await createNodeWorkspaceServer({
    root: value.root,
    port: 0,
    pollIntervalMs: 20,
    allowedOrigins: ["https://editor.example"],
    ...options
  });
  cleanups.push(() => service.close());
  const first = createHttpWorkspaceProvider({ baseUrl: service.connectionUrl, pollIntervalMs: 20 });
  const second = createHttpWorkspaceProvider({
    baseUrl: service.url,
    token: service.token,
    pollIntervalMs: 20
  });
  cleanups.push(
    () => first.disconnect(),
    () => second.disconnect()
  );
  await first.connect();
  await second.connect();
  return { ...value, service, first, second };
}

test("two real HTTP clients share one directory and stale drafts do not overwrite", async () => {
  const { first, second, root } = await fixture();
  const a = await first.readText("packs/main.json"),
    b = await second.readText("packs/main.json");
  const changed = waitForEvent(
    second,
    (event) => event.type === "change" && event.changes.some((entry) => entry.path === a.path)
  );
  const draft = '{"draft":"second"}';
  const saved = await first.writeText(a.path, '{"saved":"first"}', {
    expectedRevision: a.revision
  });
  const event = await changed;
  expect(event.type).toBe("change");
  await expect(
    second.writeText(b.path, draft, { expectedRevision: b.revision })
  ).rejects.toMatchObject({
    code: "workspace.conflict",
    actualRevision: saved.revision,
    expectedRevision: b.revision
  });
  expect(draft).toBe('{"draft":"second"}');
  expect(await readFile(join(root, a.path), "utf8")).toBe('{"saved":"first"}');
});

test("parallel HTTP requests with identical revisions have one winner", async () => {
  const { first, second } = await fixture();
  const before = await first.readText("packs/main.json");
  const results = await Promise.allSettled([
    first.writeText(before.path, "A", { expectedRevision: before.revision }),
    second.writeText(before.path, "B", { expectedRevision: before.revision })
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  expect(rejected.reason).toBeInstanceOf(WorkspaceConflictError);
});

test("native registry loading also works across the HTTP provider", async () => {
  const { first } = await fixture();
  await verifyProviderConformance(first);
  const loaded = await loadWorkspace(first, { configureRegistry });
  expect(loaded.registry.getValue("test.definition", "hero")).toEqual({
    value: 1,
    extension: "kept"
  });
  expect(loaded.files).toHaveLength(1);
});

test("HTTP binary assets are revision checked and unversioned requests are not cached", async () => {
  const { first } = await fixture();
  const asset = await first.read("assets/model.bin");
  const response = await fetch(first.assetUrl(asset.path, asset.revision));
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
  expect(response.headers.get("cache-control")).toContain("immutable");
  await first.write(asset.path, new Uint8Array([4, 5]), { expectedRevision: asset.revision });
  expect((await fetch(first.assetUrl(asset.path, asset.revision))).status).toBe(409);
  expect((await fetch(first.assetUrl(asset.path))).headers.get("cache-control")).toBe("no-store");
});

test("tokens, explicit origins, host validation and expected revisions guard actual writes", async () => {
  const { service } = await fixture();
  const target = new URL("api/file?path=packs/main.json", service.url);
  expect((await fetch(target, { method: "PUT", body: "oops" })).status).toBe(401);
  expect((await fetch(target, { headers: { Origin: "https://untrusted.example" } })).status).toBe(
    403
  );
  const headers = { Authorization: "Bearer " + service.token, Origin: "https://editor.example" };
  const response = await fetch(target, { headers });
  expect(response.status).toBe(200);
  expect(response.headers.get("access-control-allow-origin")).toBe("https://editor.example");
  expect((await fetch(target, { method: "PUT", headers, body: "oops" })).status).toBe(400);
  const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
    const request = httpRequest(
      target,
      { headers: { ...headers, Host: "outside.example" } },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      }
    );
    request.once("error", reject);
    request.end();
  });
  expect(wrongHost).toBe(403);
  expect((await fetch(new URL("api/launch", service.url), { headers })).status).toBe(403);
  const preflight = await fetch(target, {
    method: "OPTIONS",
    headers: { Origin: "https://editor.example" }
  });
  expect(preflight.status).toBe(204);
});

test("browser disconnect stops notifications and reconnect reads current files", async () => {
  const { first, second } = await fixture();
  const events: unknown[] = [];
  const off = second.subscribe((event) => {
    if (event.type === "change") events.push(event);
  });
  await second.disconnect();
  const before = await first.readText("packs/main.json");
  await first.writeText(before.path, "new", { expectedRevision: before.revision });
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(events).toHaveLength(0);
  await second.connect();
  expect((await second.readText(before.path)).text).toBe("new");
  off();
});

test("cancelling a pending connection cannot silently restart subscriptions", async () => {
  let complete: (response: Response) => void = () => undefined;
  const provider = createHttpWorkspaceProvider({
    baseUrl: "http://127.0.0.1:4317/",
    fetch: () =>
      new Promise<Response>((resolve) => {
        complete = resolve;
      })
  });
  const pending = provider.connect();
  await provider.disconnect();
  complete(new Response(JSON.stringify({ manifest: {}, revision: "test", capabilities: {} })));
  await expect(pending).rejects.toMatchObject({ code: "workspace.disconnected" });
});

test("a recovered connection requests a full rescan even without a file change", async () => {
  const { service } = await fixture();
  let fail = true;
  const provider = createHttpWorkspaceProvider({
    baseUrl: service.connectionUrl,
    pollIntervalMs: 20,
    fetch(input, init) {
      if (String(input).includes("/api/changes") && fail) {
        fail = false;
        return Promise.reject(new Error("Temporary transport failure"));
      }
      return fetch(input, init);
    }
  });
  cleanups.push(() => provider.disconnect());
  await provider.connect();
  const disconnected = waitForEvent(provider, (event) => event.type === "disconnect");
  const recovered = waitForEvent(
    provider,
    (event) => event.type === "change" && event.reset === true
  );
  await disconnected;
  const event = await recovered;
  expect(event).toMatchObject({ type: "change", reset: true, changes: [] });
});

test("external file edits reach browser subscriptions", async () => {
  const { root, first } = await fixture();
  const event = waitForEvent(
    first,
    (value) =>
      value.type === "change" && value.changes.some((entry) => entry.path === "assets/model.bin")
  );
  await writeFile(join(root, "assets/model.bin"), new Uint8Array([7, 8, 9]));
  await event;
  expect([...(await first.read("assets/model.bin")).bytes]).toEqual([7, 8, 9]);
});

test("same-origin static mounts and launcher preserve module paths and protect symlinks", async () => {
  const staticDirectory = await createFixture();
  cleanups.push(staticDirectory.cleanup);
  await mkdir(join(staticDirectory.root, "js"));
  await writeFile(
    join(staticDirectory.root, "index.html"),
    "<!doctype html><script type=module src=./js/app.js></script>"
  );
  await writeFile(join(staticDirectory.root, "js/app.js"), "export const app = true;");
  await symlink("/etc/passwd", join(staticDirectory.root, "escape.txt"));
  const { service } = await fixture({ staticMounts: { "/character": staticDirectory.root } });
  const page = await fetch(new URL("character/?workspace=test", service.url));
  expect(await page.text()).toContain("./js/app.js");
  expect(
    (await fetch(new URL("character/js/app.js", service.url))).headers.get("content-type")
  ).toContain("javascript");
  expect((await fetch(new URL("character/escape.txt", service.url))).status).toBe(403);
  const launcher = await (await fetch(new URL("api/launch", service.url))).json();
  expect(new URL(launcher.links[0].href, service.url).searchParams.get("workspace")).toBe(
    service.connectionUrl
  );
  expect(new URL(service.connectionUrl).hash).toContain("token=");
  expect(new URL(service.connectionUrl).search).toBe("");
  expect(await (await fetch(service.url)).text()).toContain("/launch.js");
});
