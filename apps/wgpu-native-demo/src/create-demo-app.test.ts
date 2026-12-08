import {
  WGPU_BATCH_STRIDE,
  WGPU_BUILTIN_MESH_ID,
  WGPU_INSTANCE_STRIDE,
  type WgpuMaterialPreset,
  type WgpuNativeHostBridge,
  type WgpuNativeInputEvent,
  type WgpuUiAction,
  type WgpuUiPanelSnapshot
} from "@gamekits/driver-wgpu";
import { describe, expect, it } from "vitest";
import { createWgpuNativeDemoApp, HUD_PANEL_ID } from "./create-demo-app";
import { DRONE_ASSET_ID, MONUMENT_ASSET_ID } from "./scene-module";

function createTestHost() {
  const frames: Array<{
    camera: Float32Array;
    instances: Float32Array;
    instanceCount: number;
    batches: Array<{ meshId: number; start: number; count: number }>;
  }> = [];
  const inputQueue: WgpuNativeInputEvent[] = [];
  const loadedMeshes = new Map<number, { assetId: string; path: string }>();
  const unloadedMeshIds: number[] = [];
  const uiSnapshots: WgpuUiPanelSnapshot[] = [];
  const uiActionQueue: WgpuUiAction[] = [];
  const materialPresets: WgpuMaterialPreset[] = [];
  let nextMeshId = 1;
  let disposed = false;

  const bridge: WgpuNativeHostBridge = {
    init(config) {
      return {
        kind: "wgpu-surface",
        surfaceId: 1,
        backend: "test-wgpu",
        width: config.width,
        height: config.height
      };
    },
    resize() {},
    submitFrame(cameraData, instanceData, instanceCount, batchData, batchCount = 0) {
      const batches: Array<{ meshId: number; start: number; count: number }> = [];
      if (batchData && batchCount > 0) {
        for (let i = 0; i < batchCount; i += 1) {
          const off = i * WGPU_BATCH_STRIDE;
          batches.push({
            meshId: batchData[off] ?? 0,
            start: batchData[off + 1] ?? 0,
            count: batchData[off + 2] ?? 0
          });
        }
      }
      frames.push({
        camera: new Float32Array(cameraData),
        instances: new Float32Array(instanceData.subarray(0, instanceCount * WGPU_INSTANCE_STRIDE)),
        instanceCount,
        batches
      });
    },
    loadMesh(assetId, sourcePath) {
      const meshId = nextMeshId++;
      loadedMeshes.set(meshId, { assetId, path: sourcePath });
      return { meshId, vertexCount: 108, indexCount: 108, hasTexture: true };
    },
    unloadMesh(meshId) {
      loadedMeshes.delete(meshId);
      unloadedMeshIds.push(meshId);
    },
    getHostInfo() {
      return { jsEngine: "v8", gpuBackend: "Metal (Test)" };
    },
    submitUiSnapshot(snapshotJson) {
      uiSnapshots.push(JSON.parse(snapshotJson) as WgpuUiPanelSnapshot);
    },
    pollUiActions() {
      return uiActionQueue.splice(0, uiActionQueue.length);
    },
    setMaterialPreset(preset) {
      materialPresets.push(preset);
    },
    pollInputEvents() {
      return inputQueue.splice(0, inputQueue.length);
    },
    dispose() {
      disposed = true;
    }
  };

  return {
    bridge,
    frames,
    inputQueue,
    loadedMeshes,
    unloadedMeshIds,
    uiSnapshots,
    uiActionQueue,
    materialPresets,
    isDisposed: () => disposed
  };
}

describe("wgpu-native-demo end-to-end TS composition", () => {
  it("boots AppHost + AssetManager(.glb) + UiCore + Koota ECS + multi-mesh batches with 1 submit per step", async () => {
    const host = createTestHost();
    const demo = createWgpuNativeDemoApp({
      width: 1280,
      height: 720,
      entityCount: 200,
      bridge: host.bridge
    });

    await demo.boot();
    expect(demo.getEntityCount()).toBe(200);

    // Real @gamekits/asset preloaded both .glb meshes via driver-wgpu AssetLoaderAdapter.
    expect(demo.assets.state(MONUMENT_ASSET_ID).status).toBe("loaded");
    expect(demo.assets.state(DRONE_ASSET_ID).status).toBe("loaded");
    expect(host.loadedMeshes.size).toBe(2);

    // 200 dynamic .glb drones + 1 hero .glb monument + 1 ground plane = 202 instances across 3 mesh batches.
    expect(demo.driver.adapters().renderer.native().instanceCount()).toBe(202);
    expect(demo.driver.adapters().renderer.native().meshBatches()).toEqual([
      { meshId: WGPU_BUILTIN_MESH_ID, start: 0, count: 1 },
      { meshId: 1, start: 1, count: 1 },
      { meshId: 2, start: 2, count: 200 }
    ]);

    // Real @gamekits/ui-core opened HUD panel and pushed declarative snapshot to native host.
    expect(demo.ui.openPanels().some((p) => p.id === HUD_PANEL_ID)).toBe(true);
    expect(host.uiSnapshots.at(-1)?.engineName).toBe("v8");
    expect(host.uiSnapshots.at(-1)?.entityCount).toBe(200);
    expect(host.uiSnapshots.at(-1)?.modelMode).toBe("glb-pbr");

    host.frames.length = 0;
    demo.step(16.6667, 16.6667, {
      fps: 120,
      jsTickMs: 0.35,
      syncMs: 0.08,
      gpuMs: 1.1,
      totalMs: 1.53
    });
    expect(host.frames).toHaveLength(1);
    const frame1 = host.frames[0]!;
    expect(frame1.instanceCount).toBe(202);
    expect(frame1.batches).toHaveLength(3);

    demo.step(16.6667, 33.3334);
    expect(host.frames).toHaveLength(2);
    const frame2 = host.frames[1]!;

    // Verify dynamic .glb drones moved between frames (slot 2 is first drone in packed buffer).
    const firstDroneOffset = 2 * WGPU_INSTANCE_STRIDE;
    const dx = Math.abs(frame2.instances[firstDroneOffset]! - frame1.instances[firstDroneOffset]!);
    const dz = Math.abs(
      frame2.instances[firstDroneOffset + 2]! - frame1.instances[firstDroneOffset + 2]!
    );
    expect(dx + dz).toBeGreaterThan(0.001);

    // Native UI action callback mutates real @gamekits/ui-core + ECS state (scale, pause, model mode, material).
    demo.dispatchUiAction({ type: "ui.set_entity_count", count: 500 });
    expect(demo.getEntityCount()).toBe(500);
    expect(host.uiSnapshots.at(-1)?.entityCount).toBe(500);

    demo.dispatchUiAction({ type: "ui.set_model_mode", mode: "cube-classic" });
    expect(demo.scene.getModelMode()).toBe("cube-classic");
    expect(demo.driver.adapters().renderer.native().meshBatches()).toEqual([
      { meshId: WGPU_BUILTIN_MESH_ID, start: 0, count: 502 }
    ]);

    demo.dispatchUiAction({ type: "ui.set_material_preset", preset: "matte" });
    expect(host.materialPresets).toEqual(["matte"]);

    // Hot-switch entity scale via InputCore keyboard event (Digit2 -> 2000).
    host.inputQueue.push({ kind: "key_down", code: "Digit2", timestamp: 50 });
    demo.step(16.6667, 50);
    expect(demo.getEntityCount()).toBe(2000);
    expect(host.frames.at(-1)!.instanceCount).toBe(2002);

    // Toggle HUD via UI action updates @gamekits/ui-core openPanels and pushes visible: false.
    demo.dispatchUiAction({ type: "ui.toggle_hud" });
    expect(demo.ui.openPanels()).toHaveLength(0);
    expect(host.uiSnapshots.at(-1)?.visible).toBe(false);

    await demo.dispose();
    expect(host.isDisposed()).toBe(true);
    expect(host.unloadedMeshIds).toEqual([1, 2]);
  });
});
