import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

// The adapter and native callers share this declaration origin. Importing the
// upstream package's separate class declarations is not a nominal type contract.
export const colyseusConsumerSource = `
import { createEndpoint, createRouter } from "@colyseus/better-call";
import { createColyseusMultiplayerBackend, type ColyseusMultiplayerNative } from "@gamekits/multiplayer-colyseus";
import { Client, ColyseusSDK, Room, Auth } from "@gamekits/multiplayer-colyseus/sdk";

const colyseusClient = new Client("http://127.0.0.1:2567");
const colyseusBackend = createColyseusMultiplayerBackend({
  endpoint: "http://127.0.0.1:2567", roomName: "release", client: colyseusClient
});
const colyseusNative = colyseusBackend.native();
const nativeClientFromFacade: Client = colyseusNative.client;
const nativeClientForFacade: ColyseusMultiplayerNative["client"] = colyseusClient;
const nativeRoomFromFacade: Room | undefined = colyseusNative.currentRoom();
const nativeRoomForFacade: ReturnType<ColyseusMultiplayerNative["currentRoom"]> = new Room("release");
const nativeAuth: Auth = nativeClientFromFacade.auth;
type ColyseusClientIsConcrete = Assert<IsAny<typeof nativeClientFromFacade> extends false ? true : false>;
assert.equal(nativeClientForFacade, nativeClientFromFacade);
assert.ok(nativeClientFromFacade instanceof ColyseusSDK);
assert.ok(nativeRoomForFacade instanceof Room);
assert.ok(nativeAuth instanceof Auth);
void nativeRoomFromFacade;

const removeEndpoint = createEndpoint("/release", { method: "DELETE" }, async () => ({ removed: true as const }));
const nativeRouter = createRouter({ remove: removeEndpoint });
type ReleaseServer = { "~rooms": {}; "~routes": typeof nativeRouter };
const nativeRequests: Array<{ url: string; method: string | undefined }> = [];
const typedNativeClient = new Client<ReleaseServer>("http://127.0.0.1:2567", {
  fetchFn: async (url, request) => {
    nativeRequests.push({ url: String(url), method: request?.method });
    return new Response(JSON.stringify({ removed: true }), { headers: { "Content-Type": "application/json" } });
  }
});
const delWithNativeOverloads: typeof typedNativeClient.http.delete = typedNativeClient.http.del;
const deleteWithAliasOverloads: typeof typedNativeClient.http.del = typedNativeClient.http.delete;
assert.equal(delWithNativeOverloads, deleteWithAliasOverloads);
const deleteResult = await typedNativeClient.http.del("/release");
const exactNativeResult: true = deleteResult.data.removed;
type HttpResultIsConcrete = Assert<IsAny<typeof deleteResult.data> extends false ? true : false>;
assert.equal(exactNativeResult, true);
assert.deepEqual(nativeRequests, [{ url: "http://127.0.0.1:2567/release", method: "DELETE" }]);
if (false) {
  // @ts-expect-error Native route inference still rejects undeclared paths.
  typedNativeClient.http.del("/missing");
  // @ts-expect-error Native DELETE result remains the precise declared literal.
  const invalidNativeResult: false = deleteResult.data.removed;
  void invalidNativeResult;
}
`;

const runtimeSource = `
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import * as supported from "@gamekits/multiplayer-colyseus/sdk";
import { createColyseusMultiplayerBackend } from "@gamekits/multiplayer-colyseus";

// Resolve the adapter's actual official dependency, including its peer context.
// This JS probe intentionally tests runtime identity, independently of TS origins.
const require = createRequire(import.meta.resolve("@gamekits/multiplayer-colyseus/sdk"));
const manifestPath = require.resolve("@colyseus/sdk/package.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
assert.equal(manifest.version, "0.17.43");
const official = await import(pathToFileURL(join(dirname(manifestPath), manifest.exports["."].import)).href);
assert.deepEqual(Object.keys(supported).sort(), Object.keys(official).sort());
for (const name of Object.keys(official)) {
  assert.equal(supported[name], official[name], "Official SDK export identity: " + name);
}
const client = new official.Client("http://127.0.0.1:2567");
const backend = createColyseusMultiplayerBackend({ endpoint: "http://127.0.0.1:2567", roomName: "release", client });
assert.equal(backend.native().client, client);
assert.ok(backend.native().client instanceof supported.Client);
assert.equal(client.http.del, client.http.delete);
console.log("Colyseus SDK official runtime exports and native client identity passed");
`;

export function verifyColyseusSdkRuntime({ consumerDir, env }) {
  writeFileSync(join(consumerDir, "colyseus-native-smoke.mjs"), runtimeSource);
  execFileSync(process.execPath, ["colyseus-native-smoke.mjs"], {
    cwd: consumerDir,
    env,
    stdio: "inherit"
  });
}
