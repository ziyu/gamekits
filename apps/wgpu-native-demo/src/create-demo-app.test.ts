import {
  WGPU_INSTANCE_STRIDE,
  type WgpuNativeHostBridge,
  type WgpuNativeInputEvent
} from "@gamekits/driver-wgpu";
import { describe, expect, it } from "vitest";
import { createWgpuNativeDemoApp } from "./create-demo-app";

function createTestHost() {
  const frames: Array<{
    camera: Float32Array;
    instances: Float32Array;
    instanceCount: number;
  }> = [];
  const inputQueue: WgpuNativeInputEvent[] = [];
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
    submitFrame(cameraData, instanceData, instanceCount) {
      frames.push({
        camera: new Float32Array(cameraData),
        instances: new Float32Array(instanceData.subarray(0, instanceCount * WGPU_INSTANCE_STRIDE)),
        instanceCount
      });
    },
    pollInputEvents() {
      return inputQueue.splice(0, inputQueue.length);
    },
    dispose() {
      disposed = true;
    }
  };

  return { bridge, frames, inputQueue, isDisposed: () => disposed };
}

describe("wgpu-native-demo end-to-end TS composition", () => {
  it("boots AppHost + Koota ECS + Camera3D + InputRouter + WgpuDriver with 1 batched submit per step", async () => {
    const host = createTestHost();
    const demo = createWgpuNativeDemoApp({
      width: 1280,
      height: 720,
      entityCount: 200,
      bridge: host.bridge
    });

    await demo.boot();
    expect(demo.getEntityCount()).toBe(200);
    // 200 dynamic entities + 3 static environment objects (ground + beacon base + beacon spire)
    expect(demo.driver.adapters().renderer.native().instanceCount()).toBe(203);

    host.frames.length = 0;
    demo.step(16.6667, 16.6667);
    expect(host.frames).toHaveLength(1);
    const frame1 = host.frames[0]!;
    expect(frame1.instanceCount).toBe(203);

    demo.step(16.6667, 33.3334);
    expect(host.frames).toHaveLength(2);
    const frame2 = host.frames[1]!;

    // Verify dynamic entities moved between frames (slot 3 is first swarm entity).
    const firstSwarmOffset = 3 * WGPU_INSTANCE_STRIDE;
    const dx = Math.abs(frame2.instances[firstSwarmOffset]! - frame1.instances[firstSwarmOffset]!);
    const dz = Math.abs(
      frame2.instances[firstSwarmOffset + 2]! - frame1.instances[firstSwarmOffset + 2]!
    );
    expect(dx + dz).toBeGreaterThan(0.001);

    // Hot-switch entity scale via InputCore keyboard event (Digit2 -> 2000).
    host.inputQueue.push({ kind: "key_down", code: "Digit2", timestamp: 50 });
    demo.step(16.6667, 50);
    expect(demo.getEntityCount()).toBe(2000);
    expect(host.frames.at(-1)!.instanceCount).toBe(2003);

    await demo.dispose();
    expect(host.isDisposed()).toBe(true);
  });
});
