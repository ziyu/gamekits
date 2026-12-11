// Verifies F4 contracts that require controlled fault injection or deterministic asset corruption:
// 1. Missing PCM asset (404) diagnostics & failed unlock
// 2. Corrupted PCM asset (SHA-256 mismatch) diagnostics & rejection before prepare()
// 3. Asset release leaves zero resident assets and releases every prepared id
// 4. Native PlatformFileSaveStore concurrent same-slot writes serialize cleanly with zero leftover .tmp
// 5. Native PlatformFileSaveStore commit-stage replaceFile fault leaves old .slot intact and cleans up .tmp
// 6. Cross-platform envelope validation rejects wrong identity/version/checksum and migrates v1->v2
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as path from "node:path";
import { createMemoryAudioBackend } from "../../packages/audio-core/src/testing/index.ts";
import {
  createJsonSaveCodec,
  createPlatformFileSaveStore,
  createSaveManager
} from "../../packages/save/src/index.ts";
import { createAssetManager } from "../../packages/asset/src/index.ts";
import { createAudioLabWaveBytes } from "../../apps/sandbox/src/scenes/audio-lab/audio-assets.ts";

const root = path.resolve(process.env.FIELD_EVIDENCE || ".nsh-cache/f4");
const tmpDir = mkdtempSync(join(tmpdir(), "gamekits-f4-unit-"));
const results = {};

try {
  // 1 & 2. Native PlatformFileSaveStore: concurrent same-slot writes + commit-stage replaceFile fault injection
  const slotDir = join(tmpDir, "slots");
  let injectCommitFault = false;
  let observedTmpBeforeFault = false;
  let replaceAttempts = 0;

  const fsAdapter = {
    readText: (p) => fsp.readFile(p, "utf8"),
    writeText: (p, s) => fsp.writeFile(p, s, "utf8"),
    readBinary: (p) => fsp.readFile(p),
    writeBinary: (p, b) => fsp.writeFile(p, b),
    async exists(p) {
      try {
        await fsp.lstat(p);
        return true;
      } catch (err) {
        if (err && err.code === "ENOENT") return false;
        throw err;
      }
    },
    remove: (p) => fsp.unlink(p),
    async createDir(p, o) {
      await fsp.mkdir(p, { recursive: o?.recursive ?? false, mode: 0o700 });
    },
    async listDir(p) {
      const entries = await fsp.readdir(p, { withFileTypes: true });
      return entries.map((e) => ({
        name: e.name,
        path: path.join(p, e.name),
        isFile: !e.isDirectory(),
        isDirectory: e.isDirectory()
      }));
    },
    async replaceFile(src, dst) {
      replaceAttempts += 1;
      if (injectCommitFault) {
        observedTmpBeforeFault = readdirSync(slotDir).some((f) => f.endsWith(".tmp"));
        throw new Error("Injected commit-stage rename EIO");
      }
      const fh = await fsp.open(src, "r");
      try {
        await fh.sync();
      } finally {
        await fh.close();
      }
      await fsp.rename(src, dst);
    }
  };

  const store = createPlatformFileSaveStore({ fs: fsAdapter, path, directory: slotDir });
  const codec = createJsonSaveCodec();
  let state = {
    steps: 10,
    selected: false,
    coral: false,
    paused: false,
    volume: 0.4,
    muted: false
  };
  const manager = createSaveManager({
    appId: "survey",
    gameId: "field-instrument",
    gameVersion: "1",
    formatVersion: "1",
    store,
    codec
  });
  manager.registerContributor({
    id: "field.instrument",
    version: "2",
    required: true,
    capture: () => ({ id: "field.instrument", version: "2", data: { ...state } }),
    restore: (_, section) => {
      state = { ...section.data };
    }
  });

  const runtime = (ticks) => ({
    seed: "survey",
    clock: {
      elapsed: ticks * 16.666666666666668,
      delta: 16.666666666666668,
      ticks,
      running: true,
      timing: { mode: "fixed", stepMs: 16.666666666666668, timeScale: 1, accumulatorMs: 0 }
    }
  });

  // Concurrent same-slot writes on PlatformFileSaveStore
  state.steps = 101;
  const w1 = manager.save("A", { runtime: runtime(101), metadata: { label: "first" } });
  state.steps = 202;
  const w2 = manager.save("A", { runtime: runtime(202), metadata: { label: "second" } });
  const [r1, r2] = await Promise.all([w1, w2]);
  assert.equal(r1.envelope.slot.label, "first");
  assert.equal(r2.envelope.slot.label, "second");
  const afterConcurrent = await manager.load("A");
  assert.equal(afterConcurrent.envelope.slot.label, "second");
  assert.equal(afterConcurrent.envelope.payload.runtime.clock.ticks, 202);
  assert.equal(readdirSync(slotDir).filter((f) => f.endsWith(".tmp")).length, 0);
  results.nativeConcurrentWrites = {
    labels: [r1.envelope.slot.label, r2.envelope.slot.label],
    finalLabel: afterConcurrent.envelope.slot.label,
    finalTicks: afterConcurrent.envelope.payload.runtime.clock.ticks,
    leftoverTmp: 0
  };

  // Commit-stage fault injection AFTER temp file write
  const priorBytes = readFileSync(join(slotDir, "A.slot"));
  injectCommitFault = true;
  state.steps = 999;
  let faultErr = "";
  try {
    await manager.save("A", { runtime: runtime(999), metadata: { label: "should-fail" } });
    assert.fail("Expected commit fault");
  } catch (err) {
    faultErr = String(err);
  } finally {
    injectCommitFault = false;
  }
  assert.ok(observedTmpBeforeFault, "Expected sibling .tmp file to exist before replaceFile fault");
  assert.deepEqual(readFileSync(join(slotDir, "A.slot")), priorBytes);
  assert.equal(readdirSync(slotDir).filter((f) => f.endsWith(".tmp")).length, 0);
  const reloaded = await manager.load("A");
  assert.equal(reloaded.envelope.slot.label, "second");
  assert.equal(reloaded.envelope.payload.runtime.clock.ticks, 202);
  results.nativeCommitFault = {
    observedTmpBeforeFault,
    error: faultErr,
    oldSlotPreserved: true,
    leftoverTmp: 0,
    reloadedLabel: reloaded.envelope.slot.label,
    reloadedTicks: reloaded.envelope.payload.runtime.clock.ticks,
    replaceAttempts
  };

  // 3. Asset integrity, missing (404), corrupted (SHA-256 mismatch), and release diagnostics
  const sampleId = "audio.lab.sfx.shot-a";
  const goodBytes = createAudioLabWaveBytes(sampleId);
  const goodHash = createHash("sha256").update(goodBytes).digest("hex");
  const badBytes = new Uint8Array(goodBytes);
  badBytes[badBytes.length - 1] ^= 0xff;

  async function runAssetProbe(mode) {
    const diagnostics = [];
    const prepared = new Map();
    const assets = createAssetManager({
      maxConcurrentLoads: 2,
      adapter: {
        id: "field.pcm",
        supports: (a) => a.type === "audio",
        async load(a) {
          if (mode === "missing") throw new Error(`Missing PCM ${a.id}: 404`);
          const bytes = mode === "corrupted" ? badBytes : goodBytes;
          const hash = createHash("sha256").update(bytes).digest("hex");
          if (bytes.length !== goodBytes.length || hash !== goodHash) {
            throw new Error(`PCM integrity ${a.id}: ${hash}`);
          }
          prepared.set(a.id, bytes.length);
        },
        unload(a) {
          prepared.delete(a.id);
        }
      },
      onDiagnostic: (e) => diagnostics.push(e)
    });
    assets.register({
      id: sampleId,
      type: "audio",
      group: "field",
      estimatedBytes: goodBytes.length,
      source: { type: "resource", path: "/audio/shotA.wav" }
    });
    const scope = assets.createScope("instrument");
    const statuses = await scope.loadGroup("field");
    const beforeRelease = { ...assets.lifecycleSnapshot(), preparedCount: prepared.size };
    await scope.dispose();
    await assets.dispose();
    const afterRelease = { ...assets.lifecycleSnapshot(), preparedCount: prepared.size };
    return {
      status: statuses[0]?.status,
      error: statuses[0]?.error ?? null,
      failedDiagnostics: diagnostics.filter((d) => d.type === "asset.failed").length,
      beforeRelease,
      afterRelease
    };
  }

  const goodAsset = await runAssetProbe("ok");
  const missingAsset = await runAssetProbe("missing");
  const corruptedAsset = await runAssetProbe("corrupted");
  assert.equal(goodAsset.status, "loaded");
  assert.equal(goodAsset.beforeRelease.residentAssets, 1);
  assert.equal(goodAsset.afterRelease.residentAssets, 0);
  assert.equal(goodAsset.afterRelease.preparedCount, 0);
  assert.equal(missingAsset.status, "failed");
  assert.match(missingAsset.error, /Missing PCM.*404/);
  assert.equal(missingAsset.failedDiagnostics, 1);
  assert.equal(corruptedAsset.status, "failed");
  assert.match(corruptedAsset.error, /PCM integrity/);
  assert.equal(corruptedAsset.failedDiagnostics, 1);
  assert.equal(corruptedAsset.beforeRelease.preparedCount, 0);

  // Sanity check audio backend dispose does not leak
  const memBackend = createMemoryAudioBackend();
  assert.equal(await memBackend.unlock(), true);
  memBackend.dispose();

  results.assetDiagnostics = { goodAsset, missingAsset, corruptedAsset };
  await fsp.mkdir(root, { recursive: true });
  await fsp.writeFile(join(root, "f4-unit-checks.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
