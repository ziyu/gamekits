import { createCameraController3D } from "@gamekits/camera-core";
import { createInputRouter } from "@gamekits/input-core";
import { describe, expect, it } from "vitest";
import {
  createWgpuDriver,
  WGPU_CAMERA_STRIDE,
  WGPU_INSTANCE_STRIDE,
  WGPU_MESH_KIND_ID,
  type WgpuNativeHostBridge,
  type WgpuNativeInputEvent,
  type WgpuSurfaceHandle
} from "../src";

type SubmittedFrame = {
  camera: Float32Array;
  instances: Float32Array;
  instanceCount: number;
  cameraRef: Float32Array;
  instanceRef: Float32Array;
};

function createMockWgpuHostBridge() {
  let surface: WgpuSurfaceHandle | undefined;
  const resizes: Array<{ width: number; height: number }> = [];
  const frames: SubmittedFrame[] = [];
  const titles: string[] = [];
  const queuedInput: WgpuNativeInputEvent[] = [];
  const listeners = new Set<(event: WgpuNativeInputEvent) => void>();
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
    submitFrame(cameraData, instanceData, instanceCount) {
      frames.push({
        camera: new Float32Array(cameraData),
        instances: new Float32Array(instanceData.subarray(0, instanceCount * WGPU_INSTANCE_STRIDE)),
        instanceCount,
        cameraRef: cameraData,
        instanceRef: instanceData
      });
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
    dispose() {
      disposed = true;
    }
  };

  return {
    bridge,
    resizes,
    frames,
    titles,
    queuedInput,
    listeners,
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
});
