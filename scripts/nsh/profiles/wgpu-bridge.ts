import {
  WGPU_BATCH_STRIDE,
  WGPU_CAMERA_STRIDE,
  WGPU_INSTANCE_STRIDE,
  type WgpuAnimationPoseCommand,
  type WgpuDrawList2D,
  type WgpuFrameStats,
  type WgpuHostInfo,
  type WgpuMaterialPreset,
  type WgpuMeshRegistration,
  type WgpuNativeHostBridge,
  type WgpuNativeInitConfig,
  type WgpuSceneLighting,
  type WgpuSurfaceHandle,
  type WgpuTextureRegistration
} from "@gamekits/driver-wgpu";

/**
 * Low-level NSH viewport port implemented by either:
 * - Native Rust `ViewportHost` (`gamekits-nsh` plugin over QuickJS binary Vec<u8> buffers), or
 * - Web NSH host bridge (`host.post("wgpu.*", ...)` targeting the browser WebGPU canvas).
 */
export type NshWgpuViewportApi = {
  readonly backendName: string;
  readonly jsEngine: string;
  open(): number;
  close(slot: number): void;
  submitFrame(
    slot: number,
    cameraBytes: Uint8Array,
    instanceBytes: Uint8Array,
    instanceCount: number,
    batchBytes: Uint8Array,
    batchCount: number
  ): void;
  submitDrawList2d?(slot: number, drawListJson: string): void;
  submitAnimationPoses?(slot: number, posesJson: string): void;
  setLighting?(slot: number, lightingJson: string): void;
  setMaterialPreset?(slot: number, preset: string): void;
  loadMeshBytes?(slot: number, assetId: string, bytes: Uint8Array): string | WgpuMeshRegistration;
  unloadMesh?(slot: number, meshId: number): void;
  loadTextureBytes?(
    slot: number,
    assetId: string,
    bytes: Uint8Array,
    mimeHint: string,
    width: number,
    height: number
  ): string | WgpuTextureRegistration;
  unloadTexture?(slot: number, assetId: string): void;
  stats?(slot: number): string | WgpuFrameStats;
  resize?(slot: number, width: number, height: number): void;
};

export type NshWgpuHostBridge = WgpuNativeHostBridge & {
  readonly slot: number;
};

export function createNshWgpuHostBridge(
  api: NshWgpuViewportApi,
  existingSlot?: number
): NshWgpuHostBridge {
  const slot = existingSlot ?? api.open();
  let disposed = false;
  let width = 1;
  let height = 1;

  const parseResult = <T>(raw: string | T): T =>
    typeof raw === "string" ? (JSON.parse(raw) as T) : raw;

  const toByteSlice = (view: ArrayBufferView, byteLength: number): Uint8Array => {
    const clamped = Math.min(view.byteLength, Math.max(0, byteLength));
    return new Uint8Array(view.buffer, view.byteOffset, clamped);
  };

  return {
    slot,
    init(config: WgpuNativeInitConfig): WgpuSurfaceHandle {
      width = Math.max(1, Math.trunc(config.width));
      height = Math.max(1, Math.trunc(config.height));
      api.resize?.(slot, width, height);
      return {
        kind: "wgpu-surface",
        surfaceId: slot,
        backend: api.backendName,
        width,
        height
      };
    },
    resize(nextWidth: number, nextHeight: number) {
      width = Math.max(1, Math.trunc(nextWidth));
      height = Math.max(1, Math.trunc(nextHeight));
      api.resize?.(slot, width, height);
    },
    submitFrame(cameraData, instanceData, instanceCount, batchData, batchCount = 0) {
      if (disposed) return;
      const camBytes = toByteSlice(cameraData, WGPU_CAMERA_STRIDE * 4);
      const instBytes = toByteSlice(instanceData, instanceCount * WGPU_INSTANCE_STRIDE * 4);
      const bBytes = batchData
        ? toByteSlice(batchData, batchCount * WGPU_BATCH_STRIDE * 4)
        : new Uint8Array(0);
      api.submitFrame(slot, camBytes, instBytes, instanceCount, bBytes, batchCount);
    },
    submitDrawList2d(drawList: WgpuDrawList2D | undefined) {
      if (disposed || !api.submitDrawList2d) return;
      api.submitDrawList2d(slot, drawList ? JSON.stringify(drawList) : "");
    },
    submitAnimationPoses(poses: readonly WgpuAnimationPoseCommand[]) {
      if (disposed || !api.submitAnimationPoses) return;
      api.submitAnimationPoses(slot, poses.length > 0 ? JSON.stringify(poses) : "");
    },
    setLighting(lighting: WgpuSceneLighting | undefined) {
      if (disposed || !api.setLighting) return;
      api.setLighting(slot, lighting ? JSON.stringify(lighting) : "");
    },
    setMaterialPreset(preset: WgpuMaterialPreset) {
      if (disposed || !api.setMaterialPreset) return;
      api.setMaterialPreset(slot, preset);
    },
    loadMeshBytes(assetId: string, bytes: Uint8Array): WgpuMeshRegistration {
      if (!api.loadMeshBytes) {
        throw new Error("Viewport API does not support loadMeshBytes");
      }
      return parseResult<WgpuMeshRegistration>(api.loadMeshBytes(slot, assetId, bytes));
    },
    unloadMesh(meshId: number) {
      if (!disposed) api.unloadMesh?.(slot, meshId);
    },
    loadTextureBytes(assetId, bytes, options): WgpuTextureRegistration {
      if (!api.loadTextureBytes) {
        throw new Error("Viewport API does not support loadTextureBytes");
      }
      return parseResult<WgpuTextureRegistration>(
        api.loadTextureBytes(
          slot,
          assetId,
          bytes,
          options?.mimeType ?? "",
          options?.width ?? 0,
          options?.height ?? 0
        )
      );
    },
    unloadTexture(assetId: string) {
      if (!disposed) api.unloadTexture?.(slot, assetId);
    },
    getFrameStats(): WgpuFrameStats | undefined {
      if (disposed || !api.stats) return undefined;
      const raw = api.stats(slot);
      if (!raw) return undefined;
      return parseResult<WgpuFrameStats>(raw);
    },
    getHostInfo(): WgpuHostInfo {
      return {
        jsEngine: api.jsEngine,
        gpuBackend: api.backendName
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      api.close(slot);
    }
  };
}
