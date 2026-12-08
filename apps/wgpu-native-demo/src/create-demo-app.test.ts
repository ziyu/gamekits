import {
  WGPU_BATCH_STRIDE,
  WGPU_BUILTIN_MESH_ID,
  WGPU_INSTANCE_STRIDE,
  type WgpuAnimationPoseCommand,
  type WgpuMaterialPreset,
  type WgpuNativeHostBridge,
  type WgpuNativeInputEvent,
  type WgpuUiAction,
  type WgpuUiPanelSnapshot
} from "@gamekits/driver-wgpu";
import { describe, expect, it } from "vitest";
import { createWgpuNativeDemoApp, HUD_PANEL_ID } from "./create-demo-app";
import { DRONE_ASSET_ID, GUARDIAN_ASSET_ID, MONUMENT_ASSET_ID } from "./scene-module";

function createTestHost(sharedDisk?: Map<string, { data: Uint8Array; metadataJson: string }>) {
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
  const animationPoses: WgpuAnimationPoseCommand[][] = [];
  const audioCommands: Array<Record<string, unknown>> = [];
  const saveDisk = sharedDisk ?? new Map<string, { data: Uint8Array; metadataJson: string }>();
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
    submitAnimationPoses(posesJson) {
      animationPoses.push(JSON.parse(posesJson) as WgpuAnimationPoseCommand[]);
    },
    loadMesh(assetId, sourcePath) {
      const meshId = nextMeshId++;
      loadedMeshes.set(meshId, { assetId, path: sourcePath });
      return {
        meshId,
        vertexCount: 108,
        indexCount: 108,
        hasTexture: true,
        ...(assetId === GUARDIAN_ASSET_ID
          ? { jointCount: 10, clipNames: ["idle", "walk", "salute"] }
          : {})
      };
    },
    unloadMesh(meshId) {
      loadedMeshes.delete(meshId);
      unloadedMeshIds.push(meshId);
    },
    getHostInfo() {
      return {
        jsEngine: "v8",
        gpuBackend: "Metal (Test)",
        audioMode: "headless-virtual",
        saveDir: "/tmp/test-saves"
      };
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
    audioCommand(commandJson) {
      audioCommands.push(JSON.parse(commandJson) as Record<string, unknown>);
      return true;
    },
    pollAudioEvents() {
      return [];
    },
    getAudioStats() {
      return {
        mode: "headless-virtual",
        unlocked: true,
        suspended: false,
        activeVoices: 1,
        eventsStarted: audioCommands.filter((c) => c.type === "start").length,
        sfxStarted: audioCommands.filter((c) => c.type === "start" && c.category === "sfx").length,
        musicStarted: audioCommands.filter((c) => c.type === "start" && c.category === "music")
          .length,
        completedEvents: 0,
        peakLevel: 0.2
      };
    },
    saveList() {
      return [...saveDisk.entries()].map(([slotId, rec]) => ({
        slotId,
        metadataJson: rec.metadataJson,
        bytes: rec.data.byteLength
      }));
    },
    saveRead(slotId) {
      const rec = saveDisk.get(slotId);
      return rec ? new Uint8Array(rec.data) : null;
    },
    saveWrite(slotId, data, metadataJson) {
      saveDisk.set(slotId, { data: new Uint8Array(data), metadataJson });
    },
    saveDelete(slotId) {
      return saveDisk.delete(slotId);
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
    animationPoses,
    audioCommands,
    saveDisk,
    isDisposed: () => disposed
  };
}

describe("wgpu-native-demo end-to-end TS composition", () => {
  it("boots AppHost + AssetManager(.glb) + Animator + Audio + Save + Koota ECS with 1 submit per step", async () => {
    const host = createTestHost();
    const demo = createWgpuNativeDemoApp({
      width: 1280,
      height: 720,
      entityCount: 200,
      bridge: host.bridge
    });

    await demo.boot();
    expect(demo.getEntityCount()).toBe(200);

    // Real @gamekits/asset preloaded all 3 .glb meshes (monument, drone, skinned guardian-walker).
    expect(demo.assets.state(MONUMENT_ASSET_ID).status).toBe("loaded");
    expect(demo.assets.state(DRONE_ASSET_ID).status).toBe("loaded");
    expect(demo.assets.state(GUARDIAN_ASSET_ID).status).toBe("loaded");
    expect(host.loadedMeshes.size).toBe(3);

    // 200 dynamic .glb drones + 3 skinned walkers + 1 monument + 1 ground = 205 instances across 4 batches.
    expect(demo.driver.adapters().renderer.native().instanceCount()).toBe(205);
    expect(demo.driver.adapters().renderer.native().meshBatches()).toEqual([
      { meshId: WGPU_BUILTIN_MESH_ID, start: 0, count: 1 },
      { meshId: 1, start: 1, count: 1 },
      { meshId: 3, start: 2, count: 3 },
      { meshId: 2, start: 5, count: 200 }
    ]);

    // Real @gamekits/ui-core opened HUD panel and pushed declarative snapshot with Phase 3 sections.
    expect(demo.ui.openPanels().some((p) => p.id === HUD_PANEL_ID)).toBe(true);
    const snap = host.uiSnapshots.at(-1)!;
    expect(snap.engineName).toBe("v8");
    expect(snap.entityCount).toBe(200);
    expect(snap.modelMode).toBe("glb-pbr");
    expect(snap.animatorState).toBe("walk");
    expect(snap.audioBgmEnabled).toBe(true);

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
    expect(frame1.instanceCount).toBe(205);
    expect(frame1.batches).toHaveLength(4);

    demo.step(16.6667, 33.3334);
    expect(host.frames).toHaveLength(2);
    const frame2 = host.frames[1]!;

    // Verify dynamic .glb drones moved between frames (slot 5 is first drone in packed buffer).
    const firstDroneOffset = 5 * WGPU_INSTANCE_STRIDE;
    const dx = Math.abs(frame2.instances[firstDroneOffset]! - frame1.instances[firstDroneOffset]!);
    const dz = Math.abs(
      frame2.instances[firstDroneOffset + 2]! - frame1.instances[firstDroneOffset + 2]!
    );
    expect(dx + dz).toBeGreaterThan(0.001);

    // Native UI action callback mutates real @gamekits/ui-core + ECS state.
    demo.dispatchUiAction({ type: "ui.set_entity_count", count: 500 });
    expect(demo.getEntityCount()).toBe(500);
    expect(host.uiSnapshots.at(-1)?.entityCount).toBe(500);

    demo.dispatchUiAction({ type: "ui.set_model_mode", mode: "cube-classic" });
    expect(demo.scene.getModelMode()).toBe("cube-classic");
    expect(demo.driver.adapters().renderer.native().meshBatches()).toEqual([
      { meshId: WGPU_BUILTIN_MESH_ID, start: 0, count: 502 },
      { meshId: 3, start: 502, count: 3 }
    ]);

    demo.dispatchUiAction({ type: "ui.set_material_preset", preset: "matte" });
    expect(host.materialPresets).toEqual(["matte"]);

    // Hot-switch entity scale via InputCore keyboard event (Digit2 -> 2000).
    host.inputQueue.push({ kind: "key_down", code: "Digit2", timestamp: 50 });
    demo.step(16.6667, 50);
    expect(demo.getEntityCount()).toBe(2000);
    expect(host.frames.at(-1)!.instanceCount).toBe(2005);

    // Toggle HUD via UI action updates @gamekits/ui-core openPanels and pushes visible: false.
    demo.dispatchUiAction({ type: "ui.toggle_hud" });
    expect(demo.ui.openPanels()).toHaveLength(0);
    expect(host.uiSnapshots.at(-1)?.visible).toBe(false);

    await demo.dispose();
    expect(host.isDisposed()).toBe(true);
    expect(host.unloadedMeshIds).toEqual([1, 2, 3]);
  });

  it("fires real @gamekits/animator-core footstep markers -> spatial @gamekits/audio-core SFX and restores full state across cold boot via @gamekits/save", async () => {
    const sharedDisk = new Map<string, { data: Uint8Array; metadataJson: string }>();

    // --- Session 1: animate, trigger footstep + salute markers, mutate state, save to disk ---
    const host1 = createTestHost(sharedDisk);
    const app1 = createWgpuNativeDemoApp({
      width: 1280,
      height: 720,
      entityCount: 200,
      bridge: host1.bridge
    });
    await app1.boot();

    // Advance 65 frames (~1.08s) so walk clip fires both footstep_left (250ms) and footstep_right (750ms).
    for (let i = 1; i <= 65; i += 1) {
      app1.step(16.6667, i * 16.6667);
    }

    const afterWalk = app1.getDemoState();
    expect(afterWalk.footstepMarkersFired).toBeGreaterThanOrEqual(2);
    expect(host1.animationPoses.length).toBeGreaterThanOrEqual(60);
    expect(host1.animationPoses.at(-1)?.length).toBe(3);

    const footstepAudioStarts = host1.audioCommands.filter(
      (cmd) =>
        cmd.type === "start" &&
        (cmd.sourceId === "sfx.footstep_left" || cmd.sourceId === "sfx.footstep_right")
    );
    expect(footstepAudioStarts.length).toBeGreaterThanOrEqual(2);

    // Trigger one-shot salute action and advance 25 frames (~416ms) to cross salute_peak (300ms).
    app1.triggerAnimatorAction();
    for (let i = 66; i <= 90; i += 1) {
      app1.step(16.6667, i * 16.6667);
    }
    expect(app1.getDemoState().saluteMarkersFired).toBeGreaterThanOrEqual(1);

    // Mutate all persisted fields before saving.
    app1.dispatchUiAction({ type: "ui.set_entity_count", count: 500 });
    app1.dispatchUiAction({ type: "ui.set_material_preset", preset: "neon" });
    app1.dispatchUiAction({ type: "ui.set_animator_state", state: "idle" });
    app1.dispatchUiAction({ type: "ui.toggle_bgm" }); // off
    app1.dispatchUiAction({ type: "ui.toggle_mute" }); // muted
    app1.dispatchUiAction({ type: "ui.set_audio_volume", volume: 0.3 });
    app1.camera.orbit(0.45, -0.15);
    app1.step(16.6667, 91 * 16.6667);

    const savedSnapshot = app1.getDemoState();
    const ok = await app1.saveGame("slot-1");
    expect(ok).toBe(true);
    expect(sharedDisk.has("slot-1")).toBe(true);
    await app1.dispose();

    // --- Session 2: cold boot with different defaults and loadOnStart: true ---
    const host2 = createTestHost(sharedDisk);
    const app2 = createWgpuNativeDemoApp({
      width: 1280,
      height: 720,
      entityCount: 200,
      loadOnStart: true,
      bridge: host2.bridge
    });
    await app2.boot();

    const restored = app2.getDemoState();
    expect(restored.lastLoadOk).toBe(true);
    expect(restored.entityCount).toBe(500);
    expect(restored.materialPreset).toBe("neon");
    expect(restored.animatorState).toBe("idle");
    expect(restored.audioBgmEnabled).toBe(false);
    expect(restored.audioMuted).toBe(true);
    expect(restored.audioVolume).toBeCloseTo(0.3, 5);
    expect(restored.camera.position.x).toBeCloseTo(savedSnapshot.camera.position.x, 4);
    expect(restored.camera.position.y).toBeCloseTo(savedSnapshot.camera.position.y, 4);
    expect(restored.camera.position.z).toBeCloseTo(savedSnapshot.camera.position.z, 4);
    expect(restored.camera.target.x).toBeCloseTo(savedSnapshot.camera.target.x, 4);

    await app2.dispose();
  });
});
