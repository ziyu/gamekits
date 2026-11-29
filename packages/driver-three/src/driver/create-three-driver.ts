import { GameError } from "@gamekits/core";
import { normalizeCameraState3D } from "@gamekits/camera-core";
import type { DriverCapabilities, DriverLifecyclePhase } from "@gamekits/driver-core";
import type { RendererBootContext } from "@gamekits/renderer-core";
import { createThreeDriverAssetLoader } from "./assets";
import { createThreeDriverCameraAdapter } from "./camera";
import { createThreeDriverCameraAdapter3D } from "./camera3d";
import { createThreeCleanup } from "./cleanup";
import { createThreeRendererWithScheduler } from "./create-three-renderer";
import { createThreeRenderScheduler } from "./render-scheduler";
import { createThreeDriverRuntime, type ThreeDriverRuntime } from "./runtime";
import type { ThreeDriverAdapters, ThreeDriverOptions, ThreeGameDriver } from "./types";

const DEFAULT_BACKGROUND_COLOR = "#111513";
const DEFAULT_CLEAR_ALPHA = 1;
const DEFAULT_CAMERA_Z = 1000;
const DEFAULT_ASSET_LOAD_TIMEOUT_MS = 30000;
const DEFAULT_DRACO_DECODER_PATH =
  "https://cdn.jsdelivr.net/npm/three@0.181.2/examples/jsm/libs/draco/";

export function createThreeDriver(options: ThreeDriverOptions = {}): ThreeGameDriver {
  const driverId = options.id ?? "three";
  let phase: DriverLifecyclePhase = "registered";
  let disposing = false;
  let runtime: ThreeDriverRuntime | undefined = resolveInjectedRuntime(options.runtime);

  const getRuntime = (): ThreeDriverRuntime | undefined => {
    return resolveInjectedRuntime(options.runtime) ?? runtime;
  };
  const requireRuntime = (): ThreeDriverRuntime => {
    const resolved = getRuntime();
    if (!resolved) {
      throw new GameError(
        "driver.three.runtime_unavailable",
        "Three driver runtime is unavailable",
        { driverId }
      );
    }

    return resolved;
  };

  const renderScheduler = createThreeRenderScheduler({
    mode: options.renderer?.renderMode ?? "immediate",
    render: () => getRuntime()?.render()
  });
  const renderer = createThreeRendererWithScheduler(
    {
      ...options.renderer,
      id: `${driverId}.renderer`,
      runtime: getRuntime
    },
    renderScheduler
  );

  const adapters: ThreeDriverAdapters = {
    renderer,
    assetLoader: createThreeDriverAssetLoader({
      id: `${driverId}.asset-loader`,
      runtime: requireRuntime
    }),
    camera: createThreeDriverCameraAdapter({ runtime: requireRuntime }),
    camera3D: createThreeDriverCameraAdapter3D({
      runtime: requireRuntime,
      requestRender: renderScheduler.request
    }),
    animation: renderer.animation
  };

  return {
    id: driverId,
    kind: "three",
    async boot(ctx: RendererBootContext) {
      if (phase === "booted" || phase === "started") {
        return;
      }
      const initialCamera = options.runtimeOptions?.camera
        ? normalizeCameraState3D({
            ...options.runtimeOptions.camera,
            viewport: { width: ctx.width, height: ctx.height }
          })
        : undefined;

      runtime =
        getRuntime() ??
        (await createThreeDriverRuntime(ctx, {
          backgroundColor:
            options.runtimeOptions?.backgroundColor ??
            options.backgroundColor ??
            DEFAULT_BACKGROUND_COLOR,
          clearAlpha:
            options.runtimeOptions?.clearAlpha ?? options.clearAlpha ?? DEFAULT_CLEAR_ALPHA,
          cameraZ: options.runtimeOptions?.cameraZ ?? DEFAULT_CAMERA_Z,
          ...(initialCamera ? { camera: initialCamera } : {}),
          assetLoadTimeoutMs:
            options.runtimeOptions?.assetLoadTimeoutMs ?? DEFAULT_ASSET_LOAD_TIMEOUT_MS,
          dracoDecoderPath: options.runtimeOptions?.dracoDecoderPath ?? DEFAULT_DRACO_DECODER_PATH
        }));
      await renderer.boot(ctx);
      if (initialCamera) {
        adapters.camera3D.applyCameraState(initialCamera);
      }
      phase = "booted";
    },
    start() {
      phase = "started";
      getRuntime()?.render();
    },
    stop() {
      phase = "stopped";
    },
    resize(size) {
      renderer.resize(size.width, size.height);
      const cameraState = adapters.camera3D.getState();
      if (cameraState)
        adapters.camera3D.applyCameraState({ ...cameraState, viewport: { ...size } });
    },
    dispose() {
      if (disposing || phase === "disposed") return;
      disposing = true;
      const cleanup = createThreeCleanup();
      try {
        cleanup.attempt(() => renderer.destroy());
      } finally {
        cleanup.attempt(() => {
          if (!options.runtime) runtime?.destroy();
        });
        runtime = undefined;
        phase = "disposed";
        disposing = false;
      }
      cleanup.finish("Three driver cleanup failed");
    },
    capabilities(): DriverCapabilities {
      return {
        renderer: true,
        assets: true,
        camera: true,
        animation: true,
        scenes: true,
        custom: {
          nativeHandles: true
        }
      };
    },
    adapters() {
      return adapters;
    },
    snapshot() {
      return {
        id: driverId,
        kind: "three",
        phase,
        capabilities: this.capabilities(),
        adapters: ["renderer", "assetLoader", "camera", "camera3D", "animation"],
        details: {
          rendererId: renderer.id,
          runtimeReady: getRuntime() !== undefined,
          resources: getRuntime()?.resources.summaries() ?? []
        }
      };
    }
  };
}

function resolveInjectedRuntime(
  runtime: ThreeDriverOptions["runtime"]
): ThreeDriverRuntime | undefined {
  return typeof runtime === "function" ? runtime() : runtime;
}
