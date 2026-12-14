import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pins from "../../../scripts/nsh/pins.json" with { type: "json" };

const [playwright, chromiumPath, baseUrl, evidence = ".nsh-cache/w3/aws"] = process.argv.slice(2);
assert(
  playwright && chromiumPath && baseUrl,
  "Usage: w3-frozen-replay.mjs PLAYWRIGHT CHROMIUM FROZEN_URL [EVIDENCE]"
);
const source = resolve(".nsh-cache/baseline-sandbox/src");
assert.equal(
  execFileSync("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" }).trim(),
  pins.gamekits
);
assert.equal(execFileSync("git", ["diff", "HEAD", "--"], { cwd: source, encoding: "utf8" }), "");
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
const { outputFiles } = await build({
  absWorkingDir: source,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  tsconfig: resolve(source, "tsconfig.base.json"),
  write: false,
  stdin: {
    resolveDir: source,
    loader: "ts",
    contents: `
import { createUiRuntime } from "@gamekits/ui-core";
import { initRapier2dPhysicsBackend } from "@gamekits/physics-rapier2d";
import { createAiLabAppSession } from "./apps/sandbox/src/scenes/ai-lab/app-session";
import { createNavigationLabAppSession } from "./apps/sandbox/src/scenes/navigation-lab/app-session";
import { listNavigationLabScenarioProviders } from "./apps/sandbox/src/scenes/navigation-lab/scenarios";
import { createMultiplayerProjectileLabRuntime } from "./apps/sandbox/src/scenes/multiplayer-projectile-lab/runtime";
import { replayAiLab, replayNavigationLab, replayProjectileLab } from ${JSON.stringify(resolve("apps/sandbox/test/w3-replay.ts"))};
export async function run(id) {
  if (id === "AI") {
    const session = await createAiLabAppSession({ uiRuntime: createUiRuntime() });
    try { return replayAiLab(session); } finally { await session.dispose(); }
  }
  if (id === "Projectile") {
    const physicsBackend = await initRapier2dPhysicsBackend({ id: "sandbox.multiplayer-projectile-lab.rapier2d" });
    const runtime = await createMultiplayerProjectileLabRuntime({ physicsBackend, latencyMs: 240 });
    try { return { result: await replayProjectileLab(runtime) }; } finally { await runtime.dispose(); }
  }
  const cases = [];
  for (const scenario of listNavigationLabScenarioProviders()) {
    for (const backend of scenario.backends) {
      const start = performance.now();
      await backend.prepare?.();
      const prepareMs = performance.now() - start;
      const session = await createNavigationLabAppSession({ uiRuntime: createUiRuntime(), scenario: scenario.definition, backend });
      try { cases.push({ scenario: scenario.definition.id, backend: backend.id, prepareMs, result: replayNavigationLab(session) }); }
      finally { await session.dispose(); }
    }
  }
  return cases;
}
`
  }
});
const { chromium } = await import(pathToFileURL(resolve(playwright)).href);
const browser = await chromium.launch({ executablePath: resolve(chromiumPath) });
const probeUrl = new URL("/_w3-probe.html", baseUrl).href;
const moduleUrl = new URL("/_w3-probe.js", baseUrl).href;
const results = {};
try {
  for (const id of ["AI", "Navigation", "Projectile"]) {
    const page = await browser.newPage();
    try {
      await page.route(probeUrl, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><title>Frozen W3 replay</title>"
        })
      );
      await page.route(moduleUrl, (route) =>
        route.fulfill({ contentType: "text/javascript", body: outputFiles[0].text })
      );
      await page.goto(probeUrl);
      results[id] = await page.evaluate(
        async ({ moduleUrl, id }) => (await import(moduleUrl)).run(id),
        { moduleUrl, id }
      );
    } catch (error) {
      results[id] = { error: String(error) };
      process.exitCode = 1;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
await mkdir(evidence, { recursive: true });
await writeFile(resolve(evidence, "frozen-replay.json"), JSON.stringify(results, null, 2) + "\n");
for (const [id, result] of Object.entries(results)) console.log(id, result.error ?? "complete");
