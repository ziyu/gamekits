import { normalizeCameraState3D } from "@gamekits/camera-core";
import { GameError } from "@gamekits/core";
import type { DriverCapabilities, DriverLifecyclePhase } from "@gamekits/driver-core";
import type { InputSourceAdapter } from "@gamekits/input-core";
import type { RendererBootContext } from "@gamekits/renderer-core";
import { createWgpuAnimationPlaybackAdapter } from "./animation";
import { createWgpuAssetLoaderAdapter, createWgpuMeshRegistry } from "./assets";
import { createWgpuAudioBackend } from "./audio-backend";
import { createWgpuCameraAdapter3D } from "./camera3d";
import { createWgpuRenderer } from "./create-wgpu-renderer";
import { createWgpuInputSource } from "./input-source";
import { createNativeFileSaveStore } from "./save-store";
import {
  WGPU_CAMERA_STRIDE,
  type WgpuDriverAdapters,
  type WgpuDriverOptions,
  type WgpuGameDriver,
  type WgpuNativeHostBridge,
  type WgpuSurfaceHandle
} from "./types";

const DEFAULT_CAMERA_POSITION = { x: 0, y: 18, z: 32 };
const DEFAULT_CAMERA_TARGET = { x: 0, y: 0, z: 0 };

export function resolveGlobalWgpuHostBridge(): WgpuNativeHostBridge | undefined {
  if (typeof globalThis !== "object" || globalThis === null) {
    return undefined;
  }
  const candidate: unknown = Reflect.get(globalThis, "__gamekitsWgpuHost");
  if (isWgpuNativeHostBridge(candidate)) {
    return candidate;
  }
  return undefined;
}

export function createWgpuDriver(options: WgpuDriverOptions = {}): WgpuGameDriver {
  const driverId = options.id ?? "wgpu";
  let phase: DriverLifecyclePhase = "registered";
  let bridge: WgpuNativeHostBridge | undefined = options.bridge;
  const cameraBuffer = new Float32Array(WGPU_CAMERA_STRIDE);
  const activeInputSources = new Set<InputSourceAdapter>();
  const meshRegistry = createWgpuMeshRegistry(driverId);

  const getBridge = (): WgpuNativeHostBridge | undefined => {
    bridge ??= resolveGlobalWgpuHostBridge();
    return bridge;
  };

  const assetLoader = createWgpuAssetLoaderAdapter({
    id: `${driverId}.assets`,
    bridge: getBridge,
    registry: meshRegistry
  });

  const renderer = createWgpuRenderer({
    id: `${driverId}.renderer`,
    bridge: getBridge,
    meshRegistry,
    cameraBuffer,
    ...(options.clearColor === undefined ? {} : { clearColor: options.clearColor }),
    ...(options.initialCapacity === undefined ? {} : { initialCapacity: options.initialCapacity }),
    ...(options.renderMode === undefined ? {} : { renderMode: options.renderMode })
  });

  const camera3D = createWgpuCameraAdapter3D({
    cameraBuffer,
    onCameraUpdated() {
      if (phase === "booted" || phase === "started") {
        renderer.native().markDirty();
      }
    }
  });

  const animation = createWgpuAnimationPlaybackAdapter({
    id: `${driverId}.animation`,
    renderer,
    bridge: getBridge
  });

  const audioBackend = createWgpuAudioBackend({
    id: `${driverId}.audio`,
    bridge: getBridge
  });

  const saveStore = createNativeFileSaveStore({
    bridge: getBridge
  });

  const adapters: WgpuDriverAdapters = {
    renderer,
    camera3D,
    assetLoader,
    animation,
    audioBackend,
    saveStore,
    createInputSource(inputOptions): InputSourceAdapter {
      const source = createWgpuInputSource({
        ...inputOptions,
        source: inputOptions.source ?? `${driverId}.input`,
        bridge: getBridge
      });
      activeInputSources.add(source);
      const originalDestroy = source.destroy.bind(source);
      source.destroy = () => {
        activeInputSources.delete(source);
        originalDestroy();
      };
      return source;
    }
  };
  return {
    id: driverId,
    kind: "wgpu",
    async boot(ctx: RendererBootContext<WgpuSurfaceHandle>) {
      if (phase === "booted" || phase === "started") {
        return;
      }
      if (!getBridge()) {
        throw new GameError(
          "driver.wgpu.bridge_unavailable",
          "Wgpu driver requires an explicit bridge option or globalThis.__gamekitsWgpuHost",
          { driverId }
        );
      }

      const initialCamera = normalizeCameraState3D({
        mode: options.initialCamera?.mode ?? "free",
        position: options.initialCamera?.position ?? DEFAULT_CAMERA_POSITION,
        target: options.initialCamera?.target ?? DEFAULT_CAMERA_TARGET,
        up: options.initialCamera?.up ?? { x: 0, y: 1, z: 0 },
        projection: options.initialCamera?.projection ?? {
          kind: "perspective",
          fovDegrees: 50,
          near: 0.1,
          far: 500
        },
        zoom: options.initialCamera?.zoom ?? 1,
        viewport: { width: ctx.width, height: ctx.height },
        ...(options.initialCamera?.targetEntity === undefined
          ? {}
          : { targetEntity: options.initialCamera.targetEntity })
      });
      camera3D.applyCameraState(initialCamera);

      await renderer.boot(ctx);
      phase = "booted";
    },
    start() {
      phase = "started";
      renderer.native().flush();
    },
    stop() {
      phase = "stopped";
    },
    resize(size) {
      renderer.resize(size.width, size.height);
      const currentCamera = camera3D.getState();
      if (currentCamera) {
        camera3D.applyCameraState({
          ...currentCamera,
          viewport: { width: size.width, height: size.height }
        });
      }
    },
    dispose() {
      if (phase === "disposed") {
        return;
      }
      for (const source of Array.from(activeInputSources)) {
        source.destroy();
      }
      activeInputSources.clear();
      animation.dispose?.();
      audioBackend.dispose();
      const activeBridge = getBridge();
      for (const assetId of meshRegistry.assetIds()) {
        const reg = meshRegistry.unregister(assetId);
        if (reg) {
          activeBridge?.unloadMesh?.(reg.meshId);
        }
      }
      meshRegistry.clear();
      renderer.destroy();
      bridge?.dispose?.();
      bridge = undefined;
      phase = "disposed";
    },
    capabilities(): DriverCapabilities {
      return {
        renderer: true,
        input: true,
        camera: true,
        assets: true,
        custom: {
          nativeHandles: true,
          batchedTypedArraySync: true,
          multiMeshInstancing: true,
          declarativeNativeUi: true,
          gpuSkeletalSkinning: true,
          nativeAudioBackend: true,
          nativeAtomicFileSave: true
        }
      };
    },
    adapters() {
      return adapters;
    },
    native() {
      return {
        bridge: getBridge(),
        renderer: renderer.native(),
        cameraBuffer,
        meshRegistry
      };
    },
    snapshot() {
      return {
        id: driverId,
        kind: "wgpu",
        phase,
        capabilities: this.capabilities(),
        adapters: [
          "renderer",
          "camera3D",
          "assetLoader",
          "animation",
          "audioBackend",
          "saveStore",
          "inputSource"
        ],
        details: {
          rendererId: renderer.id,
          bridgeReady: getBridge() !== undefined,
          instanceCount: renderer.native().instanceCount(),
          loadedMeshes: meshRegistry.assetIds().length
        }
      };
    }
  };
}

function isWgpuNativeHostBridge(value: unknown): value is WgpuNativeHostBridge {
  return (
    typeof value === "object" &&
    value !== null &&
    "init" in value &&
    typeof value.init === "function" &&
    "resize" in value &&
    typeof value.resize === "function" &&
    "submitFrame" in value &&
    typeof value.submitFrame === "function"
  );
}
