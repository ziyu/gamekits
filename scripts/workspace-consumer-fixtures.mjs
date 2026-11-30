import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const workspaceConsumerSource = String.raw`
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadWorkspace, WorkspaceConflictError } from "@gamekits/workspace";
import { createHttpWorkspaceProvider } from "@gamekits/workspace/browser";
import { createNodeWorkspaceServer } from "@gamekits/workspace/node";

const root = await mkdtemp(join(tmpdir(), "gamekits-workspace-consumer-"));
let service;
let provider;
try {
  await mkdir(join(root, "packs"));
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "workspace.json"), JSON.stringify({
    schemaVersion: 1, id: "release.workspace", name: "Release workspace",
    packRoots: ["packs"], assetRoots: ["assets"]
  }));
  await writeFile(join(root, "packs/main.json"), JSON.stringify({
    id: "release.pack", version: "1",
    entries: [{ type: "release.item", id: "wood", data: { amount: 3 } }]
  }));
  service = await createNodeWorkspaceServer({ root, port: 0 });
  provider = createHttpWorkspaceProvider({ baseUrl: service.connectionUrl });
  const candidate = await loadWorkspace(provider, {
    configureRegistry(registry) { registry.registerType({ type: "release.item" }); }
  });
  assert.equal(candidate.registry.getValue("release.item", "wood").amount, 3);
  const saved = await provider.writeText("assets/check.txt", "published", { expectedRevision: null });
  await assert.rejects(
    provider.writeText(saved.path, "stale", { expectedRevision: "stale" }),
    WorkspaceConflictError
  );
  assert.equal((await provider.readText(saved.path)).text, "published");
  await provider.remove(saved.path, { expectedRevision: saved.revision });

  const launcher = await fetch(service.url);
  assert.equal(launcher.status, 200);
  assert.match(await launcher.text(), /launch\.js/);
  for (const asset of ["launch.js", "launch.css"]) {
    const response = await fetch(new URL(asset, service.url));
    assert.equal(response.status, 200);
    assert.ok((await response.text()).length > 0);
  }

  const require = createRequire(import.meta.url);
  const manifestPath = require.resolve("@gamekits/workspace/package.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const bin = manifest.bin?.["gamekits-workspace"];
  assert.equal(typeof bin, "string", "Published workspace must expose its CLI");
  assert.match(await readFile(join(dirname(manifestPath), bin), "utf8"), /^#!\/usr\/bin\/env node/);
  // Execute the installed bin shim, not a source path, to verify npm/pnpm bin metadata.
  const cli = spawn(join(process.cwd(), "node_modules/.bin/gamekits-workspace"), [root, "--port", "0"], {
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  let errorOutput = "";
  cli.stderr.on("data", (chunk) => { errorOutput += chunk; });
  const exited = new Promise((resolve) => cli.once("exit", (code, signal) => resolve({ code, signal })));
  let timer;
  try {
    const url = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Published workspace CLI did not start")), 10000);
      cli.once("error", reject);
      cli.once("exit", () => reject(new Error("Published workspace CLI exited before startup: " + errorOutput)));
      cli.stdout.on("data", (chunk) => {
        output += chunk;
        const match = output.match(/Workspace launcher: (http:\/\/127\.0\.0\.1:\d+\/)/);
        if (match) resolve(match[1]);
      });
    });
    assert.equal((await fetch(url)).status, 200);
    assert.doesNotMatch(output, /token=/);
  } finally {
    clearTimeout(timer);
    cli.kill("SIGTERM");
  }
  const result = await exited;
  assert.equal(result.code, 0, "Published workspace CLI must stop cleanly: " + errorOutput);
  console.log("Published workspace directory, HTTP, launcher and installed CLI passed");
} finally {
  await provider?.disconnect();
  await service?.close();
  await rm(root, { recursive: true, force: true });
}
`;

/** Validate assets and bin metadata after installation, without workspace aliases. */
export function verifyWorkspaceConsumer({ consumerDir, env = process.env }) {
  writeFileSync(join(consumerDir, "workspace-smoke.mjs"), workspaceConsumerSource);
  execFileSync(process.execPath, ["workspace-smoke.mjs"], {
    cwd: consumerDir,
    env,
    stdio: "inherit",
    timeout: 30000
  });
}
