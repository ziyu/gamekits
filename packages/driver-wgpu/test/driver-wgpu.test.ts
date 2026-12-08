import { createAssetManager } from "@gamekits/asset";
import { runAudioBackendConformance } from "@gamekits/audio-core/testing";
import { createCameraController3D } from "@gamekits/camera-core";
import { createInputRouter } from "@gamekits/input-core";
import { createSaveManager } from "@gamekits/save";
import { describe, expect, it } from "vitest";
import {
  createNativeFileSaveStore,
  createWgpuAudioBackend,
  createWgpuDriver,
  WGPU_BATCH_STRIDE,
  WGPU_BUILTIN_MESH_ID,
  WGPU_CAMERA_STRIDE,
  WGPU_INSTANCE_STRIDE,
  WGPU_MESH_KIND_ID,
  type WgpuAnimationPoseCommand,
  type WgpuAudioEventRecord,
  type WgpuNativeHostBridge,
  type WgpuNativeInputEvent,
  type WgpuSurfaceHandle,
  type WgpuUiAction
} from "../src";
type SubmittedFrame = {
  camera: Float32Array;
  instances: Float32Array;
  instanceCount: number;
  batches: Array<{ meshId: number; start: number; count: number }>;
  cameraRef: Float32Array;
  instanceRef: Float32Array;
};

function createMockWgpuHostBridge() {
  let surface: WgpuSurfaceHandle | undefined;
  const resizes: Array<{ width: number; height: number }> = [];
  const frames: SubmittedFrame[] = [];
  const poseBatches: WgpuAnimationPoseCommand[][] = [];
  const audioCommands: Array<Record<string, unknown>> = [];
  const queuedAudioEvents: WgpuAudioEventRecord[] = [];
  const saveSlots = new Map<string, { data: Uint8Array; metadataJson: string }>();
  const titles: string[] = [];
  const queuedInput: WgpuNativeInputEvent[] = [];
  const listeners = new Set<(event: WgpuNativeInputEvent) => void>();
  const loadedMeshes = new Map<number, { assetId: string; source: string | Uint8Array }>();
  const unloadedMeshIds: number[] = [];
  const uiSnapshots: string[] = [];
  const queuedUiActions: WgpuUiAction[] = [];
  let nextMeshId = 1;
  let disposed = false;

  const bridge: WgpuNativeHostBridge = {
    init(config) {
      surface = {
        kind: "wgpu-surface",
        surfaceId: 42,
        backend: "mock-metal",
        width: config.width,
        height: config.height
      };
      return surface;
    },
    resize(width, height) {
      resizes.push({ width, height });
    },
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
        batches,
        cameraRef: cameraData,
        instanceRef: instanceData
      });
    },
    loadMesh(assetId, sourcePath) {
      const meshId = nextMeshId++;
      loadedMeshes.set(meshId, { assetId, source: sourcePath });
      return { meshId, vertexCount: 108, indexCount: 108, hasTexture: true };
    },
    loadMeshBytes(assetId, bytes) {
      const meshId = nextMeshId++;
      loadedMeshes.set(meshId, { assetId, source: new Uint8Array(bytes) });
      return { meshId, vertexCount: 36, indexCount: 36, hasTexture: false };
    },
    unloadMesh(meshId) {
      loadedMeshes.delete(meshId);
      unloadedMeshIds.push(meshId);
    },
    getHostInfo() {
      return { jsEngine: "v8", gpuBackend: "Metal (Mock)" };
    },
    submitUiSnapshot(snapshotJson) {
      uiSnapshots.push(snapshotJson);
    },
    pollUiActions() {
      return queuedUiActions.splice(0, queuedUiActions.length);
    },
    setTitle(title) {
      titles.push(title);
    },
    pollInputEvents() {
      return queuedInput.splice(0, queuedInput.length);
    },
    onInputEvent(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    submitAnimationPoses(posesJson) {
      poseBatches.push(JSON.parse(posesJson) as WgpuAnimationPoseCommand[]);
    },
    audioCommand(commandJson) {
      audioCommands.push(JSON.parse(commandJson) as Record<string, unknown>);
      return true;
    },
    pollAudioEvents() {
      return queuedAudioEvents.splice(0, queuedAudioEvents.length);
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
        peakLevel: 0.25
      };
    },
    saveList() {
      return [...saveSlots.entries()].map(([slotId, rec]) => ({
        slotId,
        metadataJson: rec.metadataJson,
        bytes: rec.data.byteLength
      }));
    },
    saveRead(slotId) {
      const rec = saveSlots.get(slotId);
      return rec ? new Uint8Array(rec.data) : null;
    },
    saveWrite(slotId, data, metadataJson) {
      saveSlots.set(slotId, { data: new Uint8Array(data), metadataJson });
    },
    saveDelete(slotId) {
      return saveSlots.delete(slotId);
    },
    dispose() {
      disposed = true;
    }
  };

  return {
    bridge,
    resizes,
    frames,
    poseBatches,
    audioCommands,
    queuedAudioEvents,
    saveSlots,
    titles,
    queuedInput,
    listeners,
    loadedMeshes,
    unloadedMeshIds,
    uiSnapshots,
    queuedUiActions,
    pushInput(event: WgpuNativeInputEvent) {
      for (const listener of listeners) {
        listener(event);
      }
    },
    isDisposed: () => disposed
  };
}

describe("@gamekits/driver-wgpu", () => {
  it("runs full lifecycle with non-DOM WgpuSurfaceHandle and cleans up on dispose", async () => {
    const mock = createMockWgpuHostBridge();
    const diagnostics: string[] = [];
    const driver = createWgpuDriver({ id: "wgpu.main", bridge: mock.bridge });

    expect(driver.snapshot().phase).toBe("registered");

    await driver.boot({
      width: 1280,
      height: 720,
      onDiagnostic: (event) => diagnostics.push(event.type)
    });

    const { renderer, camera3D } = driver.adapters();
    expect(driver.snapshot().phase).toBe("booted");
    expect(renderer.getView()).toEqual({
      kind: "wgpu-surface",
      surfaceId: 42,
      backend: "mock-metal",
      width: 1280,
      height: 720
    });
    expect(diagnostics).toContain("renderer.booted");

    driver.start?.();
    expect(driver.snapshot().phase).toBe("started");

    driver.resize?.({ width: 1600, height: 900 });
    expect(mock.resizes).toEqual([{ width: 1600, height: 900 }]);
    expect(renderer.getView().width).toBe(1600);
    expect(camera3D.getState()?.viewport).toEqual({ width: 1600, height: 900 });

    driver.stop?.();
    expect(driver.snapshot().phase).toBe("stopped");

    driver.dispose();
    expect(driver.snapshot().phase).toBe("disposed");
    expect(mock.isDisposed()).toBe(true);
    expect(renderer.native().instanceCount()).toBe(0);

    // Dispose is idempotent.
    driver.dispose();
    expect(driver.snapshot().phase).toBe("disposed");
  });

  it("batches structural and per-frame mutations into a single TypedArray submitFrame call", async () => {
    const mock = createMockWgpuHostBridge();
    const driver = createWgpuDriver({
      bridge: mock.bridge,
      initialCapacity: 16,
      renderMode: "immediate"
    });
    await driver.boot({ width: 800, height: 600 });
    const { renderer } = driver.adapters();
    const native = renderer.native();

    mock.frames.length = 0;

    native.batch(() => {
      for (let i = 0; i < 40; i += 1) {
        renderer.createObject({
          id: `box-${i}`,
          type: i % 2 === 0 ? "cube" : "pillar",
          transform: {
            position: { x: i * 1.5, y: i * 0.25, z: -i },
            rotation: { x: 0.1, y: 0.2, z: 0.3 },
            scale: { x: 1, y: 2, z: 3 }
          },
          props: { color: [0.2, 0.5, 0.9, 1], emissive: 0.25 }
        });
      }
    });

    // Only one FFI call despite 40 creations + capacity growth from 16 -> 64.
    expect(mock.frames).toHaveLength(1);
    const frame = mock.frames[0]!;
    expect(frame.instanceCount).toBe(40);
    expect(frame.instances.length).toBe(40 * WGPU_INSTANCE_STRIDE);

    // Check slot 3 packing precision.
    const base = 3 * WGPU_INSTANCE_STRIDE;
    expect(frame.instances[base]).toBeCloseTo(4.5, 5);
    expect(frame.instances[base + 1]).toBeCloseTo(0.75, 5);
    expect(frame.instances[base + 2]).toBeCloseTo(-3, 5);
    expect(frame.instances[base + 3]).toBe(WGPU_MESH_KIND_ID.pillar);
    expect(frame.instances[base + 4]).toBeCloseTo(0.1, 5);
    expect(frame.instances[base + 5]).toBeCloseTo(0.2, 5);
    expect(frame.instances[base + 6]).toBeCloseTo(0.3, 5);
    expect(frame.instances[base + 7]).toBe(1);
    expect(frame.instances[base + 8]).toBeCloseTo(1, 5);
    expect(frame.instances[base + 9]).toBeCloseTo(2, 5);
    expect(frame.instances[base + 10]).toBeCloseTo(3, 5);
    expect(frame.instances[base + 11]).toBeCloseTo(0.25, 5);
    expect(frame.instances[base + 12]).toBeCloseTo(0.2, 5);
    expect(frame.instances[base + 13]).toBeCloseTo(0.5, 5);
    expect(frame.instances[base + 14]).toBeCloseTo(0.9, 5);
    expect(frame.instances[base + 15]).toBeCloseTo(1, 5);

    // Steady-state frame updates reuse the exact same Float32Array reference (zero reallocation).
    const prevBufferRef = frame.instanceRef;
    native.batch(() => {
      const slot0 = native.getSlot("box-0");
      native.writeSlotTransform(slot0, 9, 8, 7, 0.5, 0.6, 0.7, 2, 2, 2);
      native.writeSlotColor(slot0, 1, 0, 0, 1, 0.8);
    });
    expect(mock.frames).toHaveLength(2);
    expect(mock.frames[1]!.instanceRef).toBe(prevBufferRef);
    expect(mock.frames[1]!.instances[0]).toBeCloseTo(9, 5);
    expect(mock.frames[1]!.instances[11]).toBeCloseTo(0.8, 5);
    expect(mock.frames[1]!.instances[12]).toBeCloseTo(1, 5);

    // Clean flush does not submit a redundant frame.
    native.flush();
    expect(mock.frames).toHaveLength(2);

    driver.dispose();
  });

  it("maintains dense instance packing via O(1) swap-remove when destroying objects", async () => {
    const mock = createMockWgpuHostBridge();
    const driver = createWgpuDriver({ bridge: mock.bridge, renderMode: "manual" });
    await driver.boot({ width: 640, height: 480 });
    const { renderer } = driver.adapters();
    const native = renderer.native();

    renderer.createObject({ id: "a", type: "cube", transform: { position: { x: 1, y: 0, z: 0 } } });
    renderer.createObject({ id: "b", type: "cube", transform: { position: { x: 2, y: 0, z: 0 } } });
    renderer.createObject({
      id: "c",
      type: "pillar",
      transform: { position: { x: 3, y: 0, z: 0 } }
    });

    expect(native.getSlot("a")).toBe(0);
    expect(native.getSlot("b")).toBe(1);
    expect(native.getSlot("c")).toBe(2);

    renderer.destroyObject("a");
    native.flush();

    expect(native.instanceCount()).toBe(2);
    expect(native.getSlot("c")).toBe(0);
    expect(native.getSlot("b")).toBe(1);
    expect(() => renderer.getObjectHandle?.("a")).toThrow(/Missing render object/);

    const latest = mock.frames.at(-1)!;
    expect(latest.instanceCount).toBe(2);
    // Slot 0 now contains "c" (x = 3, meshKind = pillar).
    expect(latest.instances[0]).toBeCloseTo(3, 5);
    expect(latest.instances[3]).toBe(WGPU_MESH_KIND_ID.pillar);
    // Slot 1 still contains "b" (x = 2, meshKind = cube).
    expect(latest.instances[WGPU_INSTANCE_STRIDE]).toBeCloseTo(2, 5);
    expect(latest.instances[WGPU_INSTANCE_STRIDE + 3]).toBe(WGPU_MESH_KIND_ID.cube);

    driver.dispose();
  });

  it("packs 3D camera state from camera-core and preserves core projection math", async () => {
    const mock = createMockWgpuHostBridge();
    const driver = createWgpuDriver({ bridge: mock.bridge, renderMode: "manual" });
    await driver.boot({ width: 1280, height: 720 });
    const { camera3D, renderer } = driver.adapters();

    const controller = createCameraController3D({
      viewport: { width: 1280, height: 720 },
      state: {
        position: { x: 0, y: 12, z: 24 },
        target: { x: 0, y: 0, z: 0 },
        projection: { kind: "perspective", fovDegrees: 60, near: 0.2, far: 400 },
        zoom: 1.25
      }
    });

    camera3D.applyCameraState(controller.getState());
    renderer.native().flush();

    const cam = mock.frames.at(-1)!.camera;
    expect(cam.length).toBe(WGPU_CAMERA_STRIDE);
    expect(cam[0]).toBeCloseTo(0, 5);
    expect(cam[1]).toBeCloseTo(12, 5);
    expect(cam[2]).toBeCloseTo(24, 5);
    expect(cam[3]).toBeCloseTo(1.25, 5);
    expect(cam[7]).toBeCloseTo(1280 / 720, 5);
    expect(cam[11]).toBe(0);
    expect(cam[12]).toBeCloseTo((60 * Math.PI) / 180, 5);
    expect(cam[13]).toBeCloseTo(0.2, 5);
    expect(cam[14]).toBeCloseTo(400, 5);

    const projected = camera3D.worldToScreen({ x: 0, y: 0, z: 0 });
    expect(projected?.visible).toBe(true);
    expect(projected?.x).toBeCloseTo(640, 2);
    expect(projected?.y).toBeCloseTo(360, 2);

    const ray = camera3D.screenToRay({ x: 640, y: 360 });
    expect(ray.origin.y).toBeCloseTo(12, 4);
    expect(ray.origin.z).toBeCloseTo(24, 4);

    driver.dispose();
  });

  it("forwards polled and pushed native events into input-core InputRouter and cleans up on dispose", async () => {
    const mock = createMockWgpuHostBridge();
    const driver = createWgpuDriver({ bridge: mock.bridge });
    await driver.boot({ width: 800, height: 600 });

    const router = createInputRouter();
    router.registerAction({
      id: "move.forward",
      name: "Move Forward",
      defaultBindings: [{ device: "keyboard", code: "KeyW", phase: "pressed" }]
    });
    router.registerAction({
      id: "camera.orbit",
      name: "Orbit",
      defaultBindings: [{ device: "mouse", phase: "moved" }]
    });
    router.addContext({ id: "gameplay", priority: 10, enabled: true });

    const actions: Array<{ actionId: string; phase: string; dx?: number | undefined }> = [];
    router.onAction((action) => {
      actions.push({
        actionId: action.actionId,
        phase: action.phase,
        dx: action.input.dx
      });
    });

    const inputSource = driver.adapters().createInputSource({
      onInput: (event) => router.handle(event),
      clock: () => 100
    });
    inputSource.start();
    expect(mock.listeners.size).toBe(1);

    // Poll path
    mock.queuedInput.push({ kind: "key_down", code: "KeyW", timestamp: 101 });
    inputSource.poll?.({ delta: 16, timestamp: 101 });

    // Push path
    mock.pushInput({ kind: "pointer_move", x: 120, y: 80, dx: 14, dy: -3, timestamp: 102 });

    expect(actions).toEqual([
      { actionId: "move.forward", phase: "pressed", dx: undefined },
      { actionId: "camera.orbit", phase: "moved", dx: 14 }
    ]);

    driver.dispose();
    expect(mock.listeners.size).toBe(0);
  });

  it("rejects duplicate ids, unsupported object types, and unknown commands cleanly", async () => {
    const mock = createMockWgpuHostBridge();
    const driver = createWgpuDriver({ bridge: mock.bridge, renderMode: "manual" });
    await driver.boot({ width: 640, height: 480 });
    const { renderer } = driver.adapters();

    renderer.createObject({ id: "dup", type: "cube" });
    expect(() => renderer.createObject({ id: "dup", type: "cube" })).toThrow(
      /Duplicate render object/
    );
    expect(() => renderer.createObject({ type: "unsupported.thing" })).toThrow(/does not support/);
    expect(() => renderer.command?.("dup", { type: "unknown.cmd" })).toThrow(
      /Unsupported render command/
    );

    driver.dispose();
  });

  it("loads and unloads .glb model assets through @gamekits/asset AssetLoaderAdapter", async () => {
    const mock = createMockWgpuHostBridge();
    const driver = createWgpuDriver({ bridge: mock.bridge, renderMode: "manual" });
    await driver.boot({ width: 1280, height: 720 });

    const assets = createAssetManager({ adapter: driver.adapters().assetLoader });
    assets.registerMany([
      {
        id: "model.monument",
        type: "model",
        source: { type: "resource", path: "beacon-monument.glb" }
      },
      {
        id: "model.inline",
        type: "model",
        source: { type: "memory", data: new Uint8Array([1, 2, 3, 4]) }
      }
    ]);

    const s1 = await assets.load("model.monument");
    const s2 = await assets.load("model.inline");
    expect(s1.status).toBe("loaded");
    expect(s2.status).toBe("loaded");

    const native = driver.adapters().renderer.native();
    const monumentMeshId = native.resolveMeshId("model.monument");
    const inlineMeshId = native.resolveMeshId("model.inline");
    expect(monumentMeshId).toBe(1);
    expect(inlineMeshId).toBe(2);
    expect(mock.loadedMeshes.get(1)?.source).toBe("beacon-monument.glb");
    expect(native.loadedMeshAssetIds()).toEqual(["model.monument", "model.inline"]);

    // Unload releases mesh on native host and is idempotent.
    await assets.unload("model.monument");
    expect(native.resolveMeshId("model.monument")).toBeUndefined();
    expect(mock.unloadedMeshIds).toEqual([1]);

    // Driver dispose cleans up remaining registered meshes.
    driver.dispose();
    expect(mock.unloadedMeshIds).toEqual([1, 2]);
  });

  it("packs multi-mesh instanced batches in a single submitFrame call and supports runtime mesh switching", async () => {
    const mock = createMockWgpuHostBridge();
    const driver = createWgpuDriver({ bridge: mock.bridge, renderMode: "manual" });
    await driver.boot({ width: 1280, height: 720 });

    const assets = createAssetManager({ adapter: driver.adapters().assetLoader });
    assets.registerMany([
      {
        id: "model.monument",
        type: "model",
        source: { type: "resource", path: "beacon-monument.glb" }
      },
      {
        id: "model.drone",
        type: "model",
        source: { type: "resource", path: "orbital-drone.glb" }
      }
    ]);
    await assets.load("model.monument");
    await assets.load("model.drone");

    const { renderer } = driver.adapters();
    const native = renderer.native();
    const monumentMeshId = native.resolveMeshId("model.monument")!;
    const droneMeshId = native.resolveMeshId("model.drone")!;

    mock.frames.length = 0;
    native.batch(() => {
      renderer.createObject({
        id: "ground",
        type: "plane",
        transform: { position: { x: 0, y: 0, z: 0 } }
      });
      renderer.createObject({
        id: "hero",
        type: "model",
        transform: { position: { x: 0, y: 1, z: 0 } },
        props: { assetId: "model.monument" }
      });
      for (let i = 0; i < 5; i += 1) {
        renderer.createObject({
          id: `drone-${i}`,
          type: "model",
          transform: { position: { x: i + 10, y: 2, z: -i } },
          props: { assetId: "model.drone" }
        });
      }
    });

    // Still strictly 1 submitFrame call across 3 distinct meshes!
    expect(mock.frames).toHaveLength(1);
    const frame = mock.frames[0]!;
    expect(frame.instanceCount).toBe(7);
    expect(frame.batches).toEqual([
      { meshId: WGPU_BUILTIN_MESH_ID, start: 0, count: 1 },
      { meshId: monumentMeshId, start: 1, count: 1 },
      { meshId: droneMeshId, start: 2, count: 5 }
    ]);

    // Verify contiguous drone data starts at slot 2 in packed buffer.
    const drone0Base = 2 * WGPU_INSTANCE_STRIDE;
    expect(frame.instances[drone0Base]).toBeCloseTo(10, 5);
    expect(frame.instances[drone0Base + 3]).toBe(WGPU_MESH_KIND_ID.mesh);

    // Runtime mesh switch moves drone-0 to builtin cube bucket and compacts drone bucket.
    native.setObjectMesh("drone-0", { meshId: WGPU_BUILTIN_MESH_ID, meshKind: "cube" });
    native.flush();
    const switched = mock.frames.at(-1)!;
    expect(switched.instanceCount).toBe(7);
    expect(switched.batches).toEqual([
      { meshId: WGPU_BUILTIN_MESH_ID, start: 0, count: 2 },
      { meshId: monumentMeshId, start: 2, count: 1 },
      { meshId: droneMeshId, start: 3, count: 4 }
    ]);
    expect(native.object("drone-0").meshId).toBe(WGPU_BUILTIN_MESH_ID);

    // Narrow declarative UI snapshot & action polling work through bridge without egui types.
    native.submitUiSnapshot({
      id: "hud.main",
      title: "HUD",
      visible: true,
      focused: false,
      engineName: "v8",
      gpuBackend: "Metal (Mock)",
      entityCount: 5,
      entityPresets: [200, 2000, 5000, 10000],
      paused: false,
      modelMode: "glb-pbr",
      materialPreset: "metallic",
      loadedMeshes: native.loadedMeshAssetIds(),
      metrics: {
        fps: 60,
        jsTickMs: 0.4,
        syncMs: 0.1,
        gpuMs: 1.2,
        totalMs: 1.7,
        drawCalls: 3,
        triangles: 344
      },
      focusScope: "game"
    });
    expect(mock.uiSnapshots).toHaveLength(1);
    expect(JSON.parse(mock.uiSnapshots[0]!).engineName).toBe("v8");

    mock.queuedUiActions.push({ type: "ui.toggle_pause" });
    expect(native.pollUiActions()).toEqual([{ type: "ui.toggle_pause" }]);

    driver.dispose();
  });

  it("drives GPU skinning pose slots and layered AnimationPlaybackFrame batches", async () => {
    const mock = createMockWgpuHostBridge();
    const driver = createWgpuDriver({ bridge: mock.bridge, renderMode: "manual" });
    await driver.boot({ width: 1280, height: 720 });

    const { assetLoader, renderer, animation } = driver.adapters();
    const assets = createAssetManager({ adapter: assetLoader });
    assets.register({
      id: "model.walker",
      type: "model",
      source: { type: "resource", path: "guardian-walker.glb" }
    });
    await assets.load("model.walker");
    const walkerMeshId = renderer.native().resolveMeshId("model.walker")!;

    renderer.createObject({
      id: "hero-0",
      type: "model",
      props: { assetId: "model.walker" }
    });
    renderer.createObject({
      id: "hero-1",
      type: "model",
      props: { assetId: "model.walker" }
    });

    expect(animation.framePolicy).toBe("continuous");
    const binding = {
      id: "binding.walker",
      graph: { type: "animator.graph" as const, id: "graph.walker" },
      clips: { walk: { type: "animation.clip" as const, id: "clip.walk" } }
    };
    animation.bind("ctrl-0", binding, "hero-0");
    animation.bind("ctrl-1", binding, "hero-1");
    renderer.native().flush();

    // Pose slots 0 & 1 are encoded into rot_vis.w as 2.0 and 3.0.
    const submitted = mock.frames.at(-1)!;
    expect(submitted.instances[7]).toBe(2);
    expect(submitted.instances[WGPU_INSTANCE_STRIDE + 7]).toBe(3);

    // applyBatch sends both controllers in a single FFI pose submission.
    animation.applyBatch?.([
      {
        controllerId: "ctrl-0",
        renderObjectId: "hero-0",
        generation: 1,
        timestamp: 250,
        layers: [
          {
            layerId: "base",
            clipId: "clip.walk",
            backendClip: "walk",
            asset: { type: "model", assetId: "model.walker" },
            kind: "state",
            timeMs: 250,
            normalizedTime: 0.25,
            speed: 1,
            loop: true,
            weight: 1,
            mode: "replace",
            seek: false
          }
        ],
        markers: [],
        reasons: ["tick"]
      },
      {
        controllerId: "ctrl-1",
        renderObjectId: "hero-1",
        generation: 1,
        timestamp: 500,
        layers: [
          {
            layerId: "base",
            clipId: "clip.walk",
            backendClip: "walk",
            asset: { type: "model", assetId: "model.walker" },
            kind: "state",
            timeMs: 500,
            normalizedTime: 0.5,
            speed: 1,
            loop: true,
            weight: 0.75,
            mode: "replace",
            seek: false
          }
        ],
        markers: [],
        reasons: ["tick"]
      }
    ]);

    expect(mock.poseBatches).toHaveLength(1);
    expect(mock.poseBatches[0]).toEqual([
      {
        poseSlot: 0,
        meshId: walkerMeshId,
        layers: [{ clipName: "walk", timeSec: 0.25, weight: 1, mode: "replace" }]
      },
      {
        poseSlot: 1,
        meshId: walkerMeshId,
        layers: [{ clipName: "walk", timeSec: 0.5, weight: 0.75, mode: "replace" }]
      }
    ]);

    // Unbind resets instance rot_vis.w back to rigid visible (1.0).
    animation.unbind("ctrl-0");
    renderer.native().flush();
    expect(mock.frames.at(-1)!.instances[7]).toBe(1);
    expect(animation.snapshot().boundControllers).toBe(1);

    driver.dispose();
  });

  it("passes @gamekits/audio-core backend conformance and forwards native completion events", async () => {
    const mock = createMockWgpuHostBridge();
    const report = await runAudioBackendConformance({
      createBackend: () => createWgpuAudioBackend({ bridge: () => mock.bridge })
    });
    expect(report.checks).toEqual([
      "unlock",
      "listener",
      "emitter",
      "start",
      "pause",
      "resume",
      "seek",
      "update",
      "bus",
      "stop"
    ]);
    expect(report.stoppedPlaybackInstances).toBe(1);

    const backend = createWgpuAudioBackend({ bridge: () => mock.bridge });
    const ended: string[] = [];
    backend.setEventListener((ev) => {
      if (ev.type === "ended") ended.push(`${ev.instanceId}:${ev.reason}`);
    });
    mock.queuedAudioEvents.push({ type: "ended", instanceId: "inst-42", reason: "completed" });
    expect(backend.pollEvents()).toBe(1);
    expect(ended).toEqual(["inst-42:completed"]);
    backend.dispose();
  });

  it("persists and restores @gamekits/save envelopes via NativeFileSaveStore and rejects path traversal", async () => {
    const mock = createMockWgpuHostBridge();
    const store = createNativeFileSaveStore({ bridge: () => mock.bridge });

    let state = { level: 7, entities: 5000, muted: true };
    const manager = createSaveManager({
      appId: "app.test",
      gameId: "game.test",
      gameVersion: "1.0.0",
      formatVersion: "1.0.0",
      store
    });
    manager.registerContributor({
      id: "scene",
      version: "1.0.0",
      required: true,
      capture: () => ({ id: "scene", version: "1.0.0", data: { ...state } }),
      restore: (_ctx, section) => {
        state = { ...(section.data as typeof state) };
      }
    });

    await manager.save("slot-1", {
      metadata: { label: "Checkpoint 1" },
      runtime: { seed: "seed-1", clock: { elapsed: 1200, ticks: 72 } }
    });
    expect(await store.exists("slot-1")).toBe(true);
    expect((await manager.list()).map((s) => s.id)).toEqual(["slot-1"]);

    state = { level: 1, entities: 200, muted: false };
    await manager.load("slot-1", { restore: true });
    expect(state).toEqual({ level: 7, entities: 5000, muted: true });

    // Path traversal and invalid keys must be rejected before reaching host bridge.
    await expect(store.read("../escape")).rejects.toThrow(/Invalid save slot id/);
    await expect(store.write("a/b", new Uint8Array([1]), { id: "a/b" })).rejects.toThrow(
      /Invalid save slot id/
    );
    await expect(store.delete("..")).rejects.toThrow(/Invalid save slot id/);

    await manager.delete("slot-1");
    expect(await store.exists("slot-1")).toBe(false);
  });
});
