import { createAppHost } from "@gamekits/app-host";
import {
  createNshWgpuHostBridge,
  createWgpuDriver,
  type WgpuGameDriver
} from "@gamekits/driver-wgpu";
import { createNshInputSource } from "@gamekits/nsh-ui/input";
import type { TinyCampSessionOptions, TinyCampViewportHandle } from "./session-types";
import { CAMP_PREVIEW, sampleCampPreview } from "./game/camp-preview";
const PREVIEW_LOGICAL = CAMP_PREVIEW.viewport;
const PREVIEW_UNIT = 20;
const previewTint = Number.parseInt(CAMP_PREVIEW.cube.color.slice(1), 16);
const PREVIEW_CUBE_RGB = [
  (previewTint >>> 16) / 255,
  ((previewTint >>> 8) & 255) / 255,
  (previewTint & 255) / 255
] as const;

export function createCampPreview(
  options: TinyCampSessionOptions,
  paused: () => boolean,
  fixedTickMs: number
) {
  let previewDriver: WgpuGameDriver | undefined;
  let previewSlotId = 0;
  let previewWidth: number = PREVIEW_LOGICAL.width;
  let previewHeight: number = PREVIEW_LOGICAL.height;
  let previewFloorId: string | undefined;
  let previewCubeId: string | undefined;
  let previewSignalId: string | undefined;
  let previewElapsed = 0;
  let previewActive = false;
  const submitPreviewFrame = (deltaMs: number) => {
    if (!previewDriver || !previewCubeId || !previewSignalId) return;
    previewElapsed += deltaMs;
    const frame = sampleCampPreview(previewElapsed);
    const native = previewDriver.adapters().renderer.native();
    native.applyObjectState(previewCubeId, {
      rotation: frame.cubeRotation,
      color: [...PREVIEW_CUBE_RGB, frame.cubeOpacity]
    });
    native.applyObjectState(previewSignalId, {
      position: {
        x: frame.signalPosition.x / PREVIEW_UNIT,
        y: frame.signalPosition.y / PREVIEW_UNIT,
        z: frame.signalPosition.z / PREVIEW_UNIT
      },
      rotation: frame.signalRotation
    });
    previewDriver.adapters().camera3D.applyCameraState({
      mode: "free",
      position: { x: 0, y: 1.4, z: 6.4 },
      target: { x: 0.4, y: 0.2, z: 0 },
      up: { x: 0, y: 1, z: 0 },
      projection: { kind: "perspective", fovDegrees: 44, near: 0.1, far: 60 },
      zoom: 1,
      viewport: { width: previewWidth, height: previewHeight }
    });
    native.flush();
  };

  let previewBooted = false;
  const previewHost = createAppHost({
    id: "sandbox.tiny-camp.preview",
    services: [
      {
        key: { id: "sandbox.tiny-camp.preview-service" },
        service: { sceneId: "tiny-camp.preview" },
        lifecycle: {
          id: "sandbox.tiny-camp.preview-service",
          async boot() {
            if (previewBooted) return;
            previewBooted = true;
            const bridge = createNshWgpuHostBridge(options.viewportApi, previewSlotId);
            previewDriver = createWgpuDriver({ id: "wgpu.tiny-camp.preview", bridge });
            await previewDriver.boot({ width: previewWidth, height: previewHeight });
            const renderer = previewDriver.adapters().renderer;
            renderer.native().setLighting({
              clear: [0.067, 0.082, 0.075, 1.0],
              keyDirection: [0.42, 0.55, 0.72, 0],
              fillDirection: [-0.45, 0.35, -0.5, 0],
              keyColor: [0.95, 0.93, 0.91, 1.8],
              fillColor: [0.55, 0.84, 0.64, 0.85],
              sky: [0.16, 0.24, 0.22, 1.0],
              ground: [0.08, 0.12, 0.1, 1.0],
              fog: [0.067, 0.082, 0.075, 1.0],
              fogRange: [24, 60, 0, 0]
            });
            const { floor, cube, signal } = CAMP_PREVIEW;
            const cubeSize = cube.size / PREVIEW_UNIT;
            const signalSize = (signal.size * signal.scale) / PREVIEW_UNIT;
            previewFloorId = renderer.createObject({
              id: "sandbox.preview.floor",
              type: "plane",
              transform: {
                position: {
                  x: floor.position.x / PREVIEW_UNIT,
                  y: floor.position.y / PREVIEW_UNIT,
                  z: floor.position.z / PREVIEW_UNIT
                },
                rotation: { x: floor.tilt + Math.PI / 2 },
                scale: {
                  x: (floor.size * floor.scale.x) / PREVIEW_UNIT,
                  y: 0.16,
                  z: (floor.size * floor.scale.y) / PREVIEW_UNIT
                }
              },
              props: { color: floor.color, opacity: floor.opacity }
            });
            previewCubeId = renderer.createObject({
              id: "sandbox.preview.cube",
              type: "cube",
              transform: {
                position: cube.position,
                rotation: cube.rotation,
                scale: { x: cubeSize, y: cubeSize, z: cubeSize }
              },
              props: { color: cube.color, emissive: 0.18, opacity: cube.opacity }
            });
            previewSignalId = renderer.createObject({
              id: "sandbox.preview.signal",
              type: "cube",
              transform: {
                position: {
                  x: signal.position.x / PREVIEW_UNIT,
                  y: signal.position.y / PREVIEW_UNIT,
                  z: signal.position.z / PREVIEW_UNIT
                },
                rotation: signal.rotation,
                scale: { x: signalSize, y: signalSize, z: signalSize }
              },
              props: { color: signal.color, emissive: 0.28 }
            });
            previewActive = true;
            submitPreviewFrame(0);
            options.onChange();
          },
          start() {
            previewDriver?.start?.();
          },
          tick(_ctx: unknown, frame: { delta: number }) {
            if (!paused() && previewActive) {
              submitPreviewFrame(frame.delta > 0 ? Math.min(frame.delta, 50) : fixedTickMs);
            }
          },
          stop() {
            previewDriver?.stop?.();
          },
          dispose() {
            previewActive = false;
            if (previewFloorId && previewDriver) {
              previewDriver.adapters().renderer.destroyObject(previewFloorId);
              previewFloorId = undefined;
            }
            if (previewCubeId && previewDriver) {
              previewDriver.adapters().renderer.destroyObject(previewCubeId);
              previewCubeId = undefined;
            }
            if (previewSignalId && previewDriver) {
              previewDriver.adapters().renderer.destroyObject(previewSignalId);
              previewSignalId = undefined;
            }
            previewDriver?.dispose();
            previewDriver = undefined;
            if (previewSlotId > 0) {
              options.viewportApi.close(previewSlotId);
              previewSlotId = 0;
            }
          }
        }
      }
    ]
  });

  const noopInputSink = createNshInputSource({ scope: "none", onInput: () => {} }).sink;

  const previewViewport: TinyCampViewportHandle = {
    host: previewHost,
    uiRuntime: options.uiRuntime,
    inputSink: noopInputSink,
    logicalSize: { width: PREVIEW_LOGICAL.width, height: PREVIEW_LOGICAL.height },
    open() {
      previewSlotId = options.viewportApi.open();
      options.onChange();
      return previewSlotId;
    },
    present() {},
    close(slot: number) {
      if (slot > 0 && slot === previewSlotId) {
        options.viewportApi.close(slot);
        previewSlotId = 0;
        options.onChange();
      }
    },
    focus() {},
    key() {},
    pick() {},
    resize(width: number, height: number) {
      previewWidth = Math.max(1, Math.round(width));
      previewHeight = Math.max(1, Math.round(height));
      previewDriver?.adapters().renderer.resize(previewWidth, previewHeight);
    },
    subscribeStatus: options.subscribeStatus
  };
  return { viewport: previewViewport, submitPreviewFrame, active: () => previewActive };
}
