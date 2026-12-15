import { onTestFinished } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";
import { createWgpu2DSceneRenderer } from "@gamekits/driver-wgpu";
import { createEventBus } from "@gamekits/event-bus";
import {
  createGasModule,
  createGasTcaDefinitions,
  createGasTraceStore,
  type GasRuntime
} from "@gamekits/gas";
import type { PlatformFileSystem, PlatformPath } from "@gamekits/platform-core";
import { initRapier3dPhysicsBackend } from "@gamekits/physics-rapier3d";
import { createPlatformFileSaveStore, createSaveManager } from "@gamekits/save";
import { createTcaModule, createTcaTraceStore, mergeTcaDefinitionSets } from "@gamekits/tca";
import { createKootaWorld } from "@gamekits/world-koota";
import {
  createSandboxDataRegistry,
  createSandboxRuntime,
  createSandboxSaveContributor,
  SANDBOX_RENDER_SIZE,
  SANDBOX_SAVE_SLOT_ID
} from "../src/scenes/tiny-camp/game";
import { createSandboxTcaDefinitions } from "../src/scenes/tiny-camp/game/modules/sandbox-tca-definitions";
import { createCharacterControllerLabCameraController } from "../src/scenes/character-controller-lab/camera-math";
import { characterControllerLabIntent } from "../src/scenes/character-controller-lab/motor";
import { createCharacterControllerLab } from "../src/scenes/character-controller-lab/runtime";

function bootTinyCampHeadless() {
  const dataRegistry = createSandboxDataRegistry();
  const renderer = createWgpu2DSceneRenderer("w1.test.wgpu2d");
  const tcaTraceStore = createTcaTraceStore({ limit: 20 });
  const gasTraceStore = createGasTraceStore({ limit: 30 });
  let gasRuntime: GasRuntime | undefined;

  const gasModule = createGasModule({
    id: "sandbox.gas",
    dataRegistry,
    traceStore: gasTraceStore,
    onRuntime(rt) {
      gasRuntime = rt;
    }
  });
  const tcaModule = createTcaModule({
    id: "sandbox.tca",
    dataRegistry,
    definitions: mergeTcaDefinitionSets(
      createSandboxTcaDefinitions(),
      createGasTcaDefinitions({ runtime: () => gasRuntime })
    ),
    traceStore: tcaTraceStore
  });

  let simClock = 0;
  const eventBus = createEventBus({ clock: () => Math.round(simClock) });
  const world = createKootaWorld();
  onTestFinished(world.dispose);
  const sandbox = createSandboxRuntime({
    seed: "tiny-camp-dev-seed",
    renderer,
    renderSize: SANDBOX_RENDER_SIZE,
    world,
    eventBus,
    dataRegistry,
    assetSummary: () => ({ assetsLoaded: 2, assetsFailed: 0 }),
    modules: [gasModule, tcaModule],
    tcaTraceStore,
    gasTraceStore,
    gasRuntime: () => gasRuntime
  });

  return {
    sandbox,
    renderer,
    step(count: number, dt = 1000 / 60) {
      for (let i = 0; i < count; i += 1) {
        simClock += dt;
        sandbox.runtime.tick(dt);
      }
    }
  };
}

function createNodePlatformFs(rootDir: string): { fs: PlatformFileSystem; path: PlatformPath } {
  const resolvePath = (p: string) => (p.startsWith(rootDir) ? p : join(rootDir, p));
  return {
    fs: {
      async readText(path) {
        return readFile(resolvePath(path), "utf8");
      },
      async writeText(path, content) {
        const target = resolvePath(path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content, "utf8");
      },
      async readBinary(path) {
        return new Uint8Array(await readFile(resolvePath(path)));
      },
      async writeBinary(path, data) {
        const target = resolvePath(path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, data);
      },
      async replaceFile(source, target) {
        await rename(resolvePath(source), resolvePath(target));
      },
      async remove(path) {
        await rm(resolvePath(path), { force: true });
      },
      async exists(path) {
        try {
          await access(resolvePath(path));
          return true;
        } catch {
          return false;
        }
      },
      async createDir(path) {
        await mkdir(resolvePath(path), { recursive: true });
      },
      async listDir(path) {
        const entries = await readdir(resolvePath(path), { withFileTypes: true });
        return entries.map((e) => ({
          name: e.name,
          path: join(path, e.name),
          isFile: e.isFile(),
          isDirectory: e.isDirectory()
        }));
      }
    },
    path: {
      join: (...parts) => join(...parts),
      dirname: (p) => dirname(p),
      basename: (p) => basename(p),
      normalize: (p) => normalize(p)
    }
  };
}

describe("W1 Migration Gate — Tiny Camp & Character Controller Lab", () => {
  it("drives Tiny Camp 2D DrawList strictly from RenderObject and propagates single-point presentation edits", async () => {
    const tc = bootTinyCampHeadless();
    await tc.renderer.boot(SANDBOX_RENDER_SIZE);
    tc.sandbox.runtime.start();
    tc.step(10);

    const workerEntity = tc.sandbox.snapshot().entities.find((e) => e.role === "worker");
    expect(workerEntity?.renderObjectId).toBeDefined();
    const nodes = tc.renderer.native().inspectNodes();
    expect(nodes.length).toBeGreaterThanOrEqual(200);

    const workerBody = nodes.find(
      (n) => n.objectId === workerEntity!.renderObjectId && n.path === "body"
    );
    expect(workerBody).toBeDefined();
    const initialTint = workerBody!.tint;

    const listBefore = tc.renderer.native().buildDrawList2D({
      x: SANDBOX_RENDER_SIZE.width / 2,
      y: SANDBOX_RENDER_SIZE.height / 2,
      zoom: 1,
      viewport: SANDBOX_RENDER_SIZE
    });
    expect(listBefore.commands.length).toBeGreaterThan(50);

    // Single-point presentation edit via RenderCommand ("target.state"):
    // changing the tint on the RenderObject immediately alters the generated DrawList2D
    // without touching any view or platform layer.
    const editedTint = 0xff33aa;
    tc.renderer.command?.(workerBody!.objectId, {
      type: "target.state",
      target: "body",
      args: { props: { tint: editedTint } }
    });

    const updatedNode = tc.renderer
      .native()
      .inspectNodes()
      .find((n) => n.objectId === workerBody!.objectId && n.path === "body");
    expect(updatedNode?.tint).toBe(editedTint);
    expect(updatedNode?.tint).not.toBe(initialTint);

    const listAfter = tc.renderer.native().buildDrawList2D({
      x: SANDBOX_RENDER_SIZE.width / 2,
      y: SANDBOX_RENDER_SIZE.height / 2,
      zoom: 1,
      viewport: SANDBOX_RENDER_SIZE
    });
    const hasEditedColor = listAfter.commands.some(
      (cmd) =>
        "fill" in cmd &&
        Array.isArray(cmd.fill) &&
        Math.abs(cmd.fill[0] - 1.0) < 0.02 &&
        Math.abs(cmd.fill[1] - 0.2) < 0.02 &&
        Math.abs(cmd.fill[2] - 0.667) < 0.02
    );
    expect(hasEditedColor).toBe(true);

    tc.sandbox.runtime.dispose();
    tc.renderer.destroy();
  });

  it("persists Tiny Camp save across cold-start file stores and diagnoses/skips corrupted .slot files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gk-w1-save-"));
    try {
      const diagnostics: Array<{ code: string; slotId?: string }> = [];
      const { fs, path } = createNodePlatformFs(dir);

      // Process 1: save Tiny Camp at tick 25
      const tc1 = bootTinyCampHeadless();
      await tc1.renderer.boot(SANDBOX_RENDER_SIZE);
      tc1.sandbox.runtime.start();
      tc1.step(25);
      const savedClock = tc1.sandbox.runtime.clock.snapshot();

      const store1 = createPlatformFileSaveStore({
        fs,
        path,
        directory: "saves",
        onDiagnostic(d) {
          diagnostics.push({ code: d.code, slotId: d.slotId });
        }
      });
      const mgr1 = createSaveManager({
        appId: "sandbox",
        gameId: "tiny-camp",
        store: store1,
        formatVersion: "1.0.0",
        gameVersion: "0.1.0"
      });
      mgr1.registerContributor(createSandboxSaveContributor(tc1.sandbox));
      await mgr1.save(SANDBOX_SAVE_SLOT_ID, {
        runtime: {
          seed: "tiny-camp-dev-seed",
          clock: { ticks: savedClock.ticks, elapsed: savedClock.elapsed }
        },
        metadata: { label: "Tiny Camp Local" }
      });
      tc1.sandbox.runtime.dispose();
      tc1.renderer.destroy();

      // Inject a corrupted .slot file alongside the valid save
      writeFileSync(join(dir, "saves", "corrupted-test.slot"), "{broken-json-truncated", "utf8");

      // Process 2 (cold start): list() must diagnose & skip corrupted .slot, and load() must restore exact tick
      const tc2 = bootTinyCampHeadless();
      await tc2.renderer.boot(SANDBOX_RENDER_SIZE);
      tc2.sandbox.runtime.start();
      tc2.step(5);

      const store2 = createPlatformFileSaveStore({
        fs,
        path,
        directory: "saves",
        onDiagnostic(d) {
          diagnostics.push({ code: d.code, slotId: d.slotId });
        }
      });
      const mgr2 = createSaveManager({
        appId: "sandbox",
        gameId: "tiny-camp",
        store: store2,
        formatVersion: "1.0.0",
        gameVersion: "0.1.0"
      });
      mgr2.registerContributor(createSandboxSaveContributor(tc2.sandbox));

      const slots = await mgr2.list();
      expect(slots.map((s) => s.id)).toEqual([SANDBOX_SAVE_SLOT_ID]);
      expect(diagnostics.some((d) => d.code === "save.corrupted")).toBe(true);

      const loaded = await mgr2.load(SANDBOX_SAVE_SLOT_ID);
      expect(loaded.envelope.payload.runtime.clock.ticks).toBe(savedClock.ticks);
      tc2.sandbox.runtime.dispose();
      tc2.renderer.destroy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("verifies Character Controller Lab Rapier3D physics + 3D analytic camera occlusion", async () => {
    const backend = await initRapier3dPhysicsBackend({
      groups: { runner: 0b0001, course: 0b0010, dynamic: 0b0100 }
    });
    const lab = createCharacterControllerLab(backend);
    const cam = createCharacterControllerLabCameraController();

    let snap = lab.snapshot();
    expect(snap.course.length).toBe(27);
    for (let i = 0; i < 4; i += 1) snap = lab.singleStep();
    expect(snap.motor.grounded).toBe(true);
    // Move near the Dive Tunnel back-wall so camera ray intersects the obstacle
    lab.moveToStation("impact");
    const tunnelPos = { x: -11.5, y: 1.0, z: 10.4 };
    cam.applyInput({ lookDeltaX: -260, lookDeltaY: 40, zoomDelta: 0 });
    const pose = cam.update(
      tunnelPos,
      1000 / 60,
      snap.course.map((o) => ({
        id: o.id,
        position: o.position,
        rotation: o.rotation,
        shape: o.shape
      }))
    );
    expect(pose.occluded).toBe(true);
    expect(pose.renderedDistance).toBeLessThan(pose.state.distance);

    // Run free-run intent + jump
    lab.reset();
    for (let i = 1; i <= 20; i += 1) {
      lab.setIntent(
        characterControllerLabIntent({
          sequence: i,
          moveX: 0.7,
          moveZ: -0.7,
          jumpPressed: i === 12,
          jumpHeld: i >= 12 && i <= 16,
          divePressed: false
        })
      );
      snap = lab.singleStep();
    }
    expect(snap.tick).toBe(20);
    expect(snap.body.position.x).toBeGreaterThan(0.1);

    lab.dispose();
  });
});
